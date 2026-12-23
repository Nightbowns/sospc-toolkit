use rayon::prelude::*;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream, UdpSocket};
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

pub const SOSPC_AGENT_PORT: u16 = 47819;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SospcAgentHello {
    pub device_id: String,
    pub hostname: String,
    pub username: String,
    pub platform: String,
    pub is_admin: bool,
    pub unattended_enabled: bool,
    pub parental_enabled: bool,
    pub version: String,
    pub port: u16,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanDevice {
    pub ip: String,
    pub mac: String,
    pub hostname: String,
    pub vendor_hint: &'static str,
    pub device_type: &'static str, // "sospc" | "router" | "windows" | "printer" | "tv_cast" | "mobile_iot" | "device"
    pub is_local: bool,
    pub has_sospc: bool,
    pub open_ports: Vec<u16>,
    pub sospc_agent: Option<SospcAgentHello>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanScanReport {
    pub subnet_prefix: String,
    pub local_ip: String,
    pub total_found: usize,
    pub sospc_count: usize,
    pub devices: Vec<LanDevice>,
}

fn probe_tcp_port(ip: Ipv4Addr, port: u16, timeout_ms: u64) -> bool {
    let addr = SocketAddr::new(IpAddr::V4(ip), port);
    TcpStream::connect_timeout(&addr, Duration::from_millis(timeout_ms)).is_ok()
}

fn probe_sospc_agent(ip: Ipv4Addr, port: u16) -> Option<SospcAgentHello> {
    let addr = SocketAddr::new(IpAddr::V4(ip), port);
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(200)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(250)));

    let req = format!(
        "GET /sospc-hello HTTP/1.1\r\nHost: {}:{}\r\nConnection: close\r\n\r\n",
        ip, port
    );
    stream.write_all(req.as_bytes()).ok()?;

    let mut buf = Vec::with_capacity(1024);
    let _ = stream.read_to_end(&mut buf);
    let resp = String::from_utf8_lossy(&buf);
    let body_start = resp.find("\r\n\r\n").map(|idx| idx + 4)?;
    let raw_body = &resp[body_start..];
    let json_start = raw_body.find('{')?;
    let json_end = raw_body.rfind('}')?;
    if json_end < json_start {
        return None;
    }
    let json_str = &raw_body[json_start..=json_end];

    let val: serde_json::Value = serde_json::from_str(json_str).ok()?;
    if val.get("app")?.as_str()? != "SOSPC_AGENT" {
        return None;
    }

    Some(SospcAgentHello {
        device_id: val
            .get("deviceId")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        hostname: val
            .get("hostname")
            .and_then(|v| v.as_str())
            .unwrap_or("Equipo SOSPC")
            .to_string(),
        username: val
            .get("username")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        platform: val
            .get("platform")
            .and_then(|v| v.as_str())
            .unwrap_or("Windows")
            .to_string(),
        is_admin: val
            .get("isAdmin")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        unattended_enabled: val
            .get("unattendedEnabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        parental_enabled: val
            .get("parentalEnabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        version: val
            .get("version")
            .and_then(|v| v.as_str())
            .unwrap_or("3.0")
            .to_string(),
        port,
    })
}

/// Fast 50-byte NetBIOS Node Status (NBSTAT UDP :137) query to resolve Windows PC names in ~10ms!
fn query_netbios_name(ip: Ipv4Addr) -> Option<String> {
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    let _ = sock.set_read_timeout(Some(Duration::from_millis(140)));
    let _ = sock.set_write_timeout(Some(Duration::from_millis(100)));

    // Standard NBSTAT wildcard "*" query packet
    const NBSTAT_PKT: [u8; 50] = [
        0xA2, 0x48, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x20, 0x43, 0x4B,
        0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41,
        0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41,
        0x00, 0x00, 0x21, 0x00, 0x01,
    ];

    let dest = SocketAddr::new(IpAddr::V4(ip), 137);
    sock.send_to(&NBSTAT_PKT, dest).ok()?;

    let mut resp = [0u8; 512];
    let (len, _) = sock.recv_from(&mut resp).ok()?;
    if len < 57 {
        return None;
    }
    let num_names = resp[56] as usize;
    let mut offset = 57;
    for _ in 0..num_names {
        if offset + 18 > len {
            break;
        }
        let name_bytes = &resp[offset..offset + 15];
        let suffix = resp[offset + 15];
        let flags = u16::from_be_bytes([resp[offset + 16], resp[offset + 17]]);
        let is_group = (flags & 0x8000) != 0;
        // Suffix 0x00 or 0x20 (Workstation / File Server) and NOT group name
        if !is_group && (suffix == 0x00 || suffix == 0x20) {
            let clean: String = name_bytes
                .iter()
                .copied()
                .filter(|b| b.is_ascii_graphic() || *b == b'-' || *b == b'_')
                .map(|b| b as char)
                .collect();
            let trimmed = clean.trim().to_string();
            if !trimmed.is_empty() {
                return Some(trimmed);
            }
        }
        offset += 18;
    }
    None
}

fn read_arp_table() -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut cmd = Command::new("arp");
    cmd.arg("-a");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    if let Ok(out) = cmd.output() {
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 3 {
                let ip = parts[0];
                let mac_raw = parts[1];
                if ip.parse::<Ipv4Addr>().is_ok()
                    && (mac_raw.contains('-') || mac_raw.contains(':'))
                    && mac_raw.len() == 17
                {
                    let mac = mac_raw.replace('-', ":").to_uppercase();
                    if mac != "FF:FF:FF:FF:FF:FF" && !mac.starts_with("01:00:5E") {
                        map.insert(ip.to_string(), mac);
                    }
                }
            }
        }
    }
    map
}

fn guess_vendor_from_mac(mac: &str) -> &'static str {
    if mac.len() < 8 {
        return "";
    }
    match &mac[0..8] {
        "00:15:5D" => "Hyper-V Virtual",
        "00:50:56" | "00:0C:29" => "VMware",
        "08:00:27" => "VirtualBox",
        "DC:A6:32" | "B8:27:EB" | "E4:5F:01" => "Raspberry Pi",
        "F4:F5:D8" | "3C:5A:B4" | "A4:77:33" | "9C:B1:DC" | "14:85:54" => "Smart TV / Cast",
        "A4:D7:3C" | "30:CD:A7" | "F4:39:09" | "48:BA:4E" => "Impresora Wi-Fi",
        "AC:BC:32" | "F0:18:98" | "28:CF:E9" | "D0:81:7A" => "Apple",
        "78:2B:46" | "00:E0:4C" | "D8:BB:C1" | "2C:F0:5D" | "4C:ED:FB" | "18:C0:4D"
        | "A8:A1:59" => "PC / Notebook",
        "3C:7C:3F" | "04:D4:C4" | "24:4B:FE" => "ASUS",
        "B4:2E:99" | "E0:D5:5E" => "Gigabyte",
        "00:D8:61" | "D4:5D:64" => "MSI",
        "8C:8D:28" | "F8:75:A4" | "98:E7:43" => "Dell / HP / Lenovo",
        "84:3C:99" | "DC:21:5C" | "A4:B1:C1" | "34:60:F9" | "50:C7:BF" | "B0:BE:76" => {
            "Router Fibra / Wi-Fi"
        }
        _ => "",
    }
}

fn resolve_hostname_fast(ip: Ipv4Addr) -> String {
    if let Some(nb) = query_netbios_name(ip) {
        return nb;
    }

    let mut cmd = Command::new("ping");
    cmd.args(["-a", "-n", "1", "-w", "90", &ip.to_string()]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    if let Ok(out) = cmd.output() {
        let text = String::from_utf8_lossy(&out.stdout);
        let ip_str = ip.to_string();
        for line in text.lines() {
            if line.contains(&ip_str) && line.contains('[') {
                if let Some(bracket_idx) = line.find('[') {
                    let before = line[..bracket_idx].trim();
                    if let Some(name) = before.split_whitespace().last() {
                        if name != ip_str && !name.is_empty() {
                            return name
                                .trim_end_matches(".home")
                                .trim_end_matches(".lan")
                                .to_string();
                        }
                    }
                }
            }
        }
    }
    String::new()
}

pub fn scan_lan_subnet(local_ipv4_str: &str) -> Result<LanScanReport, String> {
    let local_ip: Ipv4Addr = local_ipv4_str
        .trim()
        .parse()
        .map_err(|_| format!("IP local inválida: {}", local_ipv4_str))?;
    let octets = local_ip.octets();
    let prefix = format!("{}.{}.{}", octets[0], octets[1], octets[2]);

    let extra_ports: &[u16] = &[47820, 7070, 445, 135, 3389, 80, 443, 62078, 8009, 9100];

    let pool = rayon::ThreadPoolBuilder::new()
        .num_threads(192)
        .build()
        .map_err(|e| e.to_string())?;

    let open_map: Mutex<HashMap<u8, Vec<u16>>> = Mutex::new(HashMap::new());
    let agent_map: Mutex<HashMap<u8, SospcAgentHello>> = Mutex::new(HashMap::new());

    // Flatten (host, port) tasks across 192 threads -> scans all 254 IPs x 11 ports in ~1.2s!
    let mut tasks: Vec<(u8, u16)> = Vec::with_capacity(254 * (extra_ports.len() + 1));
    for host in 1u8..=254u8 {
        tasks.push((host, SOSPC_AGENT_PORT));
        let ip = Ipv4Addr::new(octets[0], octets[1], octets[2], host);
        if ip != local_ip {
            for &p in extra_ports {
                tasks.push((host, p));
            }
        }
    }

    pool.install(|| {
        tasks.into_par_iter().for_each(|(host, port)| {
            let ip = Ipv4Addr::new(octets[0], octets[1], octets[2], host);
            if port == SOSPC_AGENT_PORT {
                if let Some(hello) = probe_sospc_agent(ip, SOSPC_AGENT_PORT) {
                    if let Ok(mut am) = agent_map.lock() {
                        am.insert(host, hello);
                    }
                    if let Ok(mut om) = open_map.lock() {
                        om.entry(host).or_default().push(SOSPC_AGENT_PORT);
                    }
                }
            } else if probe_tcp_port(ip, port, 110) {
                if let Ok(mut om) = open_map.lock() {
                    om.entry(host).or_default().push(port);
                }
            }
        });
    });

    let arp_map = read_arp_table();
    let mut open_by_host = open_map.into_inner().unwrap_or_default();
    let mut agent_by_host = agent_map.into_inner().unwrap_or_default();

    let mut candidates: Vec<(Ipv4Addr, String, Vec<u16>, Option<SospcAgentHello>)> = Vec::new();
    for host in 1u8..=254u8 {
        let ip = Ipv4Addr::new(octets[0], octets[1], octets[2], host);
        let ip_s = ip.to_string();
        let mac = arp_map.get(&ip_s).cloned().unwrap_or_default();
        let mut open = open_by_host.remove(&host).unwrap_or_default();
        open.sort_unstable();
        let agent = agent_by_host.remove(&host);

        if ip == local_ip || agent.is_some() || !open.is_empty() || !mac.is_empty() {
            candidates.push((ip, mac, open, agent));
        }
    }

    let mut devices: Vec<LanDevice> = pool.install(|| {
        candidates
            .into_par_iter()
            .map(|(ip, mac, open_ports, sospc_agent)| {
                let is_local = ip == local_ip;
                let has_sospc = sospc_agent.is_some();
                let host_last_octet = ip.octets()[3];

                let hostname = if let Some(ref ag) = sospc_agent {
                    ag.hostname.clone()
                } else {
                    resolve_hostname_fast(ip)
                };

                let vendor_hint = guess_vendor_from_mac(&mac);

                let device_type = if has_sospc {
                    "sospc"
                } else if host_last_octet == 1 || host_last_octet == 254 {
                    "router"
                } else if open_ports.contains(&9100) {
                    "printer"
                } else if open_ports.contains(&445)
                    || open_ports.contains(&135)
                    || open_ports.contains(&3389)
                    || open_ports.contains(&7070)
                {
                    "windows"
                } else if open_ports.contains(&8009) {
                    "tv_cast"
                } else if open_ports.contains(&62078) {
                    "mobile_iot"
                } else {
                    "device"
                };

                LanDevice {
                    ip: ip.to_string(),
                    mac,
                    hostname,
                    vendor_hint,
                    device_type,
                    is_local,
                    has_sospc,
                    open_ports,
                    sospc_agent,
                }
            })
            .collect()
    });

    devices.sort_by(|a, b| {
        let rank = |d: &LanDevice| -> u8 {
            if d.has_sospc && !d.is_local {
                0
            } else if d.device_type == "windows" {
                1
            } else if d.has_sospc && d.is_local {
                2
            } else if d.device_type == "router" {
                3
            } else if d.device_type == "printer" || d.device_type == "tv_cast" {
                4
            } else {
                5
            }
        };
        rank(a).cmp(&rank(b)).then_with(|| {
            let oa = a.ip.parse::<Ipv4Addr>().map(|x| x.octets()[3]).unwrap_or(255);
            let ob = b.ip.parse::<Ipv4Addr>().map(|x| x.octets()[3]).unwrap_or(255);
            oa.cmp(&ob)
        })
    });

    let sospc_count = devices.iter().filter(|d| d.has_sospc && !d.is_local).count();
    let total_found = devices.len();

    Ok(LanScanReport {
        subnet_prefix: prefix,
        local_ip: local_ip.to_string(),
        total_found,
        sospc_count,
        devices,
    })
}

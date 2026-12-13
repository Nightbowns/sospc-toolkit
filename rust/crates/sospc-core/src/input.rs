use serde::Deserialize;

#[derive(Debug, Deserialize)]
pub struct MonitorRect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum InputCommand {
    Move {
        x: f64,
        y: f64,
        #[serde(default)]
        rect: Option<MonitorRect>,
    },
    Down {
        x: f64,
        y: f64,
        b: String,
        #[serde(default)]
        rect: Option<MonitorRect>,
    },
    Up {
        x: f64,
        y: f64,
        b: String,
        #[serde(default)]
        rect: Option<MonitorRect>,
    },
    Wheel {
        d: i32,
    },
    Key {
        vk: u16,
        down: bool,
    },
    Char {
        c: String,
    },
}

pub fn init_dpi_awareness() {
    #[cfg(windows)]
    unsafe {
        windows_sys::Win32::UI::WindowsAndMessaging::SetProcessDPIAware();
    }
}

#[cfg(windows)]
mod win32 {
    use super::{InputCommand, MonitorRect};
    use std::mem::size_of;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP,
        KEYEVENTF_UNICODE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN,
        MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL,
        MOUSEINPUT,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SetCursorPos, SM_CXSCREEN, SM_CYSCREEN,
    };

    #[inline]
    unsafe fn move_norm(nx: f64, ny: f64, rect: Option<&MonitorRect>) {
        let (ox, oy, w, h) = match rect {
            Some(r) if r.w > 1 && r.h > 1 => (r.x, r.y, r.w, r.h),
            _ => (
                0,
                0,
                GetSystemMetrics(SM_CXSCREEN).max(1),
                GetSystemMetrics(SM_CYSCREEN).max(1),
            ),
        };
        let cx = ox + (nx.clamp(0.0, 1.0) * ((w - 1) as f64)).round() as i32;
        let cy = oy + (ny.clamp(0.0, 1.0) * ((h - 1) as f64)).round() as i32;
        SetCursorPos(cx, cy);
    }

    #[inline]
    unsafe fn send_mouse_flag(flags: u32, mouse_data: i32) {
        let input = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: 0,
                    dy: 0,
                    mouseData: mouse_data as u32,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        SendInput(1, &input, size_of::<INPUT>() as i32);
    }

    #[inline]
    unsafe fn mouse_btn(btn: &str, down: bool) {
        let flag = match (btn, down) {
            ("left", true) => MOUSEEVENTF_LEFTDOWN,
            ("left", false) => MOUSEEVENTF_LEFTUP,
            ("right", true) => MOUSEEVENTF_RIGHTDOWN,
            ("right", false) => MOUSEEVENTF_RIGHTUP,
            ("middle", true) => MOUSEEVENTF_MIDDLEDOWN,
            ("middle", false) => MOUSEEVENTF_MIDDLEUP,
            _ => 0,
        };
        if flag != 0 {
            send_mouse_flag(flag, 0);
        }
    }

    #[inline]
    unsafe fn key_vk(vk: u16, down: bool) {
        let input = INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if down { 0 } else { KEYEVENTF_KEYUP },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        SendInput(1, &input, size_of::<INPUT>() as i32);
    }

    #[inline]
    unsafe fn type_unicode_str(s: &str) {
        if let Some(ch) = s.chars().next() {
            let mut utf16_buf = [0u16; 2];
            let units = ch.encode_utf16(&mut utf16_buf);
            let mut inputs: Vec<INPUT> = Vec::with_capacity(units.len() * 2);
            for &unit in units.iter() {
                inputs.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: 0,
                            wScan: unit,
                            dwFlags: KEYEVENTF_UNICODE,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                });
                inputs.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: 0,
                            wScan: unit,
                            dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                });
            }
            if !inputs.is_empty() {
                SendInput(inputs.len() as u32, inputs.as_ptr(), size_of::<INPUT>() as i32);
            }
        }
    }

    pub fn inject(cmd: &InputCommand) {
        unsafe {
            match cmd {
                InputCommand::Move { x, y, rect } => move_norm(*x, *y, rect.as_ref()),
                InputCommand::Down { x, y, b, rect } => {
                    move_norm(*x, *y, rect.as_ref());
                    mouse_btn(b, true);
                }
                InputCommand::Up { x, y, b, rect } => {
                    move_norm(*x, *y, rect.as_ref());
                    mouse_btn(b, false);
                }
                InputCommand::Wheel { d } => send_mouse_flag(MOUSEEVENTF_WHEEL, *d),
                InputCommand::Key { vk, down } => key_vk(*vk, *down),
                InputCommand::Char { c } => type_unicode_str(c),
            }
        }
    }
}

pub fn execute_input_command(cmd: &InputCommand) {
    #[cfg(windows)]
    win32::inject(cmd);

    #[cfg(not(windows))]
    let _ = cmd;
}

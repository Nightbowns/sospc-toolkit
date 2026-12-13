use rayon::prelude::*;
use serde::Serialize;
use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering as AtomicOrdering};
use std::sync::Arc;
use std::time::{Instant, UNIX_EPOCH};

#[cfg(windows)]
use std::os::windows::fs::MetadataExt;

#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

const TOP_FILES_LIMIT: usize = 150;
const MAX_SEARCH_RESULTS: usize = 200;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Category {
    Videos = 0,
    Images = 1,
    Audio = 2,
    Archives = 3,
    Installers = 4,
    Documents = 5,
    System = 6,
    Other = 7,
}

impl Category {
    pub fn as_str(self) -> &'static str {
        match self {
            Category::Videos => "videos",
            Category::Images => "images",
            Category::Audio => "audio",
            Category::Archives => "archives",
            Category::Installers => "installers",
            Category::Documents => "documents",
            Category::System => "system",
            Category::Other => "other",
        }
    }

    pub fn from_ext(ext: &str) -> Self {
        match ext {
            "mp4" | "mkv" | "avi" | "mov" | "wmv" | "flv" | "webm" | "m4v" | "mpg" | "mpeg"
            | "ts" => Category::Videos,
            "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" | "svg" | "ico" | "tiff" | "tif"
            | "psd" | "raw" | "heic" => Category::Images,
            "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" | "wma" | "opus" => Category::Audio,
            "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" | "iso" | "img" | "vhd"
            | "vhdx" => Category::Archives,
            "exe" | "msi" | "msix" | "cab" | "apk" | "dmg" | "deb" => Category::Installers,
            "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "rtf" | "csv"
            | "odt" | "ods" | "md" | "epub" => Category::Documents,
            "tmp" | "temp" | "log" | "bak" | "old" | "dmp" | "sys" | "dll" | "msi_cache"
            | "etl" => Category::System,
            _ => Category::Other,
        }
    }
}

fn is_secret_ext(ext: &str) -> bool {
    matches!(
        ext,
        "kdbx"
            | "pfx"
            | "p12"
            | "pem"
            | "key"
            | "ppk"
            | "ovpn"
            | "pst"
            | "ost"
            | "rdp"
            | "jks"
            | "keystore"
            | "env"
    )
}

pub fn extract_ext_lower(filename: &str) -> String {
    if let Some(dot) = filename.rfind('.') {
        if dot > 0 && dot + 1 < filename.len() {
            return filename[dot + 1..].to_ascii_lowercase();
        }
    }
    String::new()
}

pub fn normalize_path(p: &str) -> String {
    let trimmed = p.trim();
    let full = match fs::canonicalize(trimmed) {
        Ok(canon) => {
            let s = canon.to_string_lossy().into_owned();
            if let Some(stripped) = s.strip_prefix(r"\\?\UNC\") {
                format!(r"\\{}", stripped)
            } else if let Some(stripped) = s.strip_prefix(r"\\?\") {
                stripped.to_string()
            } else {
                s
            }
        }
        Err(_) => trimmed.replace('/', r"\"),
    };

    if full.len() > 3 && (full.ends_with('\\') || full.ends_with('/')) {
        full[..full.len() - 1].to_string()
    } else if full.len() == 2 && full.as_bytes()[1] == b':' {
        format!(r"{}\", full)
    } else {
        full
    }
}

#[inline]
fn join_win_path(dir: &str, name: &str) -> String {
    if dir.ends_with('\\') || dir.ends_with('/') {
        let mut s = String::with_capacity(dir.len() + name.len());
        s.push_str(dir);
        s.push_str(name);
        s
    } else {
        let mut s = String::with_capacity(dir.len() + 1 + name.len());
        s.push_str(dir);
        s.push('\\');
        s.push_str(name);
        s
    }
}

fn basename_or_self(p: &str) -> String {
    if p.len() <= 3 && p.ends_with('\\') {
        return p.to_string();
    }
    Path::new(p)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| p.to_string())
}

const SYSTEM_OR_APP_SEGMENTS: &[&str] = &[
    r"\windows\",
    r"\program files\",
    r"\program files (x86)\",
    r"\programdata\",
    r"\$recycle.bin\",
    r"\system volume information\",
    r"\recovery\",
    r"\perflogs\",
    r"\node_modules\",
    r"\.git\",
    r"\.cache\",
    r"\cache\",
    r"\appdata\local\temp\",
    r"\appdata\local\packages\",
    r"\riot games\",
    r"\steamlibrary\",
    r"\steamapps\",
    r"\epic games\",
    r"\gog games\",
    r"\xboxgames\",
    r"\ea games\",
    r"\ubisoft\",
];

const PERSONAL_PATH_HINTS: &[&str] = &[
    r"\desktop",
    r"\escritorio",
    r"\documents",
    r"\documentos",
    r"\pictures",
    r"\imágenes",
    r"\imagenes",
    r"\downloads",
    r"\descargas",
    r"\videos",
    r"\music",
    r"\música",
    r"\onedrive",
    r"\dropbox",
    r"\google drive",
    r"\whatsapp",
    r"\telegram",
    r"\fotos",
    r"\photos",
    r"\respaldo",
    r"\backup",
    r"\backups",
    r"\facturas",
    r"\contabilidad",
    r"\clientes",
    r"\personal",
    r"\privado",
    r"\scans",
    r"\escaneos",
];

fn is_root_users_dir(lp: &str) -> bool {
    let b = lp.as_bytes();
    b.len() == 8 && b[0].is_ascii_alphabetic() && &lp[1..] == r":\users"
}

fn is_system_or_app_path(lp: &str) -> bool {
    let wrapped = format!(r"\{}\", lp.trim_end_matches('\\'));
    if wrapped.len() > 4 {
        let bytes = wrapped.as_bytes();
        if bytes[0] == b'\\' && bytes[1].is_ascii_alphabetic() && bytes[2] == b':' && bytes[3] == b'\\'
        {
            let rest = &wrapped[4..wrapped.len() - 1];
            if matches!(
                rest,
                "windows"
                    | "program files"
                    | "program files (x86)"
                    | "programdata"
                    | "$recycle.bin"
                    | "system volume information"
                    | "riot games"
                    | "gog games"
                    | "epic games"
                    | "xboxgames"
            ) {
                return true;
            }
        }
    }
    SYSTEM_OR_APP_SEGMENTS.iter().any(|seg| wrapped.contains(seg))
}

fn has_personal_path_hint(lp: &str) -> bool {
    PERSONAL_PATH_HINTS.iter().any(|hint| lp.contains(hint))
}

#[derive(Clone, Debug)]
struct FileEntry {
    name: String,
    size: u64,
    mtime: u64,
    category: Category,
    is_secret: bool,
}

#[derive(Clone, Debug)]
struct FolderNode {
    path: String,
    name: String,
    parent_idx: Option<usize>,
    sub_dirs: Vec<usize>,
    files: Vec<FileEntry>,
    size: u64,
    file_count: u64,
    dir_count: u64,
    mtime: u64,
    doc_count: u64,
    doc_bytes: u64,
    img_count: u64,
    img_bytes: u64,
    vid_count: u64,
    vid_bytes: u64,
    secret_count: u64,
    sensitivity: &'static str,
    sensitivity_reasons: Vec<String>,
}

impl FolderNode {
    fn compute_sensitivity(&mut self) {
        let lp = self.path.to_lowercase();
        let is_sys_app = is_system_or_app_path(&lp);
        let is_personal_hint = has_personal_path_hint(&lp);
        let is_users_tree = lp.contains(r"\users\") && !lp.contains(r"\appdata\");
        let is_root_users = is_root_users_dir(&lp);

        let mut reasons: Vec<String> = Vec::new();
        let mut level: &'static str = "none";

        if self.secret_count > 0 && !is_sys_app {
            reasons.push(format!("Claves/respaldos ({})", self.secret_count));
            level = "high";
        }

        if !is_sys_app && (is_personal_hint || is_users_tree || is_root_users) {
            if self.doc_count >= 3 || self.doc_bytes >= 2 * 1024 * 1024 {
                reasons.push(format!("Documentos ({})", self.doc_count));
                level = "high";
            }
            if self.img_count >= 10 || self.img_bytes >= 20 * 1024 * 1024 {
                reasons.push(format!("Imágenes/Fotos ({})", self.img_count));
                level = "high";
            }
            if self.vid_count >= 2 || self.vid_bytes >= 100 * 1024 * 1024 {
                reasons.push(format!("Videos ({})", self.vid_count));
                if level == "none" {
                    level = "medium";
                }
            }
            if is_personal_hint && level == "none" && self.file_count > 0 {
                reasons.push("Carpeta personal".to_string());
                level = "medium";
            }
        } else if !is_sys_app && !lp.contains(r"\appdata\") {
            if self.doc_count >= 15 && self.doc_bytes >= 5 * 1024 * 1024 {
                reasons.push(format!("Documentos ({})", self.doc_count));
                if level == "none" {
                    level = "medium";
                }
            }
            if self.img_count >= 40 && self.img_bytes >= 50 * 1024 * 1024 {
                reasons.push(format!("Imágenes ({})", self.img_count));
                if level == "none" {
                    level = "medium";
                }
            }
        }

        reasons.truncate(3);
        self.sensitivity = level;
        self.sensitivity_reasons = reasons;
    }
}

struct RawScannedDir {
    path: String,
    name: String,
    mtime: u64,
    files: Vec<FileEntry>,
    children: Vec<RawScannedDir>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressEvent {
    pub files_scanned: u64,
    pub dirs_scanned: u64,
    pub total_bytes: u64,
    pub access_errors: u64,
    pub current_path: String,
    pub elapsed_ms: u64,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryStat {
    pub size: u64,
    pub count: u64,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoriesMap {
    pub videos: CategoryStat,
    pub images: CategoryStat,
    pub audio: CategoryStat,
    pub archives: CategoryStat,
    pub installers: CategoryStat,
    pub documents: CategoryStat,
    pub system: CategoryStat,
    pub other: CategoryStat,
}

impl CategoriesMap {
    fn get_mut(&mut self, cat: Category) -> &mut CategoryStat {
        match cat {
            Category::Videos => &mut self.videos,
            Category::Images => &mut self.images,
            Category::Audio => &mut self.audio,
            Category::Archives => &mut self.archives,
            Category::Installers => &mut self.installers,
            Category::Documents => &mut self.documents,
            Category::System => &mut self.system,
            Category::Other => &mut self.other,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TopFileItem {
    pub name: String,
    pub path: String,
    pub dir: String,
    pub size: u64,
    pub mtime: u64,
    pub category: &'static str,
    pub ext: String,
}

#[derive(Clone)]
struct HeapFileCandidate {
    size: u64,
    dir_idx: usize,
    file_idx: usize,
}

impl PartialEq for HeapFileCandidate {
    fn eq(&self, other: &Self) -> bool {
        self.size == other.size
    }
}
impl Eq for HeapFileCandidate {}

// Reversed ordering so BinaryHeap acts as a Min-Heap of the largest files
impl PartialOrd for HeapFileCandidate {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for HeapFileCandidate {
    fn cmp(&self, other: &Self) -> Ordering {
        other.size.cmp(&self.size)
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Breadcrumb {
    pub name: String,
    pub path: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ExplorerItem {
    #[serde(rename = "dir", rename_all = "camelCase")]
    Dir {
        name: String,
        path: String,
        size: u64,
        file_count: u64,
        dir_count: u64,
        mtime: u64,
        sensitivity: &'static str,
        sensitivity_reasons: Vec<String>,
        doc_count: u64,
        img_count: u64,
        secret_count: u64,
        percent_of_parent: f64,
        percent_of_root: f64,
    },
    #[serde(rename = "file", rename_all = "camelCase")]
    File {
        name: String,
        path: String,
        size: u64,
        mtime: u64,
        category: &'static str,
        ext: String,
        percent_of_parent: f64,
        percent_of_root: f64,
    },
}

impl ExplorerItem {
    fn size(&self) -> u64 {
        match self {
            ExplorerItem::Dir { size, .. } => *size,
            ExplorerItem::File { size, .. } => *size,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChildrenPayload {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub file_count: u64,
    pub dir_count: u64,
    pub parent_path: Option<String>,
    pub breadcrumbs: Vec<Breadcrumb>,
    pub items: Vec<ExplorerItem>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectSubDir {
    pub name: String,
    pub size: u64,
    pub file_count: u64,
    pub sensitivity: &'static str,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectSampleFile {
    pub name: String,
    pub ext: String,
    pub size: u64,
    pub category: &'static str,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionStat {
    pub ext: String,
    pub count: u64,
    pub size: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInspectPayload {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub file_count: u64,
    pub dir_count: u64,
    pub mtime: u64,
    pub sensitivity: &'static str,
    pub sensitivity_reasons: Vec<String>,
    pub doc_count: u64,
    pub doc_bytes: u64,
    pub img_count: u64,
    pub img_bytes: u64,
    pub vid_count: u64,
    pub vid_bytes: u64,
    pub secret_count: u64,
    pub top_sub_dirs: Vec<InspectSubDir>,
    pub sample_files: Vec<InspectSampleFile>,
    pub top_extensions: Vec<ExtensionStat>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResultItem {
    #[serde(rename = "type")]
    pub item_type: &'static str,
    pub name: String,
    pub path: String,
    pub dir: String,
    pub size: u64,
    pub mtime: u64,
    pub category: &'static str,
    pub ext: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryPayload {
    pub root_path: String,
    pub cancelled: bool,
    pub total_bytes: u64,
    pub files_scanned: u64,
    pub dirs_scanned: u64,
    pub access_errors: u64,
    pub elapsed_ms: u64,
    pub categories: CategoriesMap,
    pub top_files: Vec<TopFileItem>,
    pub root_children: Option<ChildrenPayload>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveNodePayload {
    pub removed_size: u64,
    pub summary: SummaryPayload,
}

struct SharedScanCounters {
    cancelled: Arc<AtomicBool>,
    files_scanned: AtomicU64,
    dirs_scanned: AtomicU64,
    total_bytes: AtomicU64,
    access_errors: AtomicU64,
    last_progress_ms: AtomicU64,
    start_instant: Instant,
}

pub struct ScanSession {
    root_path: String,
    cancelled: bool,
    files_scanned: u64,
    dirs_scanned: u64,
    total_bytes: u64,
    access_errors: u64,
    elapsed_ms: u64,
    categories: CategoriesMap,
    top_files: Vec<TopFileItem>,
    nodes: Vec<FolderNode>,
    path_to_idx: HashMap<String, usize>,
    removed_nodes: HashSet<usize>,
}

#[inline]
fn round_one_decimal(pct: f64) -> f64 {
    (pct * 10.0).round() / 10.0
}

fn scan_dir_parallel<F>(
    dir_path: String,
    dir_name: String,
    counters: &SharedScanCounters,
    on_progress: &F,
) -> Option<RawScannedDir>
where
    F: Fn(ProgressEvent) + Sync,
{
    if counters.cancelled.load(AtomicOrdering::Relaxed) {
        return None;
    }

    counters.dirs_scanned.fetch_add(1, AtomicOrdering::Relaxed);

    let read_dir = match fs::read_dir(&dir_path) {
        Ok(rd) => rd,
        Err(_) => {
            counters.access_errors.fetch_add(1, AtomicOrdering::Relaxed);
            return Some(RawScannedDir {
                path: dir_path,
                name: dir_name,
                mtime: 0,
                files: Vec::new(),
                children: Vec::new(),
            });
        }
    };

    let mut files = Vec::new();
    let mut sub_dirs: Vec<(String, String)> = Vec::new();
    let mut local_bytes: u64 = 0;
    let mut local_files: u64 = 0;
    let mut local_errors: u64 = 0;
    let mut latest_mtime: u64 = 0;

    for entry_res in read_dir {
        if counters.cancelled.load(AtomicOrdering::Relaxed) {
            break;
        }
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => {
                local_errors += 1;
                continue;
            }
        };

        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => {
                local_errors += 1;
                continue;
            }
        };

        // Skip symbolic links and Windows NTFS junctions/reparse points
        #[cfg(windows)]
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            continue;
        }
        if meta.file_type().is_symlink() {
            continue;
        }

        let name = entry.file_name().to_string_lossy().into_owned();

        if meta.is_dir() {
            let sub_path = join_win_path(&dir_path, &name);
            sub_dirs.push((sub_path, name));
        } else if meta.is_file() {
            let size = meta.len();
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);

            if mtime > latest_mtime {
                latest_mtime = mtime;
            }

            let ext = extract_ext_lower(&name);
            let category = Category::from_ext(&ext);
            let is_secret = !ext.is_empty() && is_secret_ext(&ext);

            files.push(FileEntry {
                name,
                size,
                mtime,
                category,
                is_secret,
            });
            local_files += 1;
            local_bytes += size;
        }
    }

    if local_files > 0 {
        counters
            .files_scanned
            .fetch_add(local_files, AtomicOrdering::Relaxed);
    }
    if local_bytes > 0 {
        counters
            .total_bytes
            .fetch_add(local_bytes, AtomicOrdering::Relaxed);
    }
    if local_errors > 0 {
        counters
            .access_errors
            .fetch_add(local_errors, AtomicOrdering::Relaxed);
    }

    // Throttled live progress emission (~150ms)
    let elapsed_ms = counters.start_instant.elapsed().as_millis() as u64;
    let prev_ms = counters.last_progress_ms.load(AtomicOrdering::Relaxed);
    if elapsed_ms >= prev_ms + 150
        && counters
            .last_progress_ms
            .compare_exchange(
                prev_ms,
                elapsed_ms,
                AtomicOrdering::Relaxed,
                AtomicOrdering::Relaxed,
            )
            .is_ok()
    {
        on_progress(ProgressEvent {
            files_scanned: counters.files_scanned.load(AtomicOrdering::Relaxed),
            dirs_scanned: counters.dirs_scanned.load(AtomicOrdering::Relaxed),
            total_bytes: counters.total_bytes.load(AtomicOrdering::Relaxed),
            access_errors: counters.access_errors.load(AtomicOrdering::Relaxed),
            current_path: dir_path.clone(),
            elapsed_ms,
        });
    }

    let children: Vec<RawScannedDir> = if sub_dirs.is_empty()
        || counters.cancelled.load(AtomicOrdering::Relaxed)
    {
        Vec::new()
    } else if sub_dirs.len() == 1 {
        let (sp, sn) = sub_dirs.pop().unwrap();
        scan_dir_parallel(sp, sn, counters, on_progress)
            .into_iter()
            .collect()
    } else {
        sub_dirs
            .into_par_iter()
            .filter_map(|(sp, sn)| scan_dir_parallel(sp, sn, counters, on_progress))
            .collect()
    };

    Some(RawScannedDir {
        path: dir_path,
        name: dir_name,
        mtime: latest_mtime,
        files,
        children,
    })
}

impl ScanSession {
    pub fn execute<F>(raw_root_path: &str, cancel_flag: Arc<AtomicBool>, on_progress: F) -> Self
    where
        F: Fn(ProgressEvent) + Sync,
    {
        let start = Instant::now();
        let root_path = normalize_path(raw_root_path);
        let root_name = basename_or_self(&root_path);

        let counters = SharedScanCounters {
            cancelled: cancel_flag.clone(),
            files_scanned: AtomicU64::new(0),
            dirs_scanned: AtomicU64::new(0),
            total_bytes: AtomicU64::new(0),
            access_errors: AtomicU64::new(0),
            last_progress_ms: AtomicU64::new(0),
            start_instant: start,
        };

        let root_raw = scan_dir_parallel(
            root_path.clone(),
            root_name.clone(),
            &counters,
            &on_progress,
        )
        .unwrap_or(RawScannedDir {
            path: root_path.clone(),
            name: root_name,
            mtime: 0,
            files: Vec::new(),
            children: Vec::new(),
        });

        let dirs_count_hint = counters.dirs_scanned.load(AtomicOrdering::Relaxed) as usize;
        let mut nodes: Vec<FolderNode> = Vec::with_capacity(dirs_count_hint.max(16));
        let mut path_to_idx: HashMap<String, usize> =
            HashMap::with_capacity(dirs_count_hint.max(16));
        let mut categories = CategoriesMap::default();
        let mut heap: BinaryHeap<HeapFileCandidate> =
            BinaryHeap::with_capacity(TOP_FILES_LIMIT + 1);

        // Flatten tree in pre-order (guaranteed parent_idx < child_idx!)
        fn flatten_raw(
            raw: RawScannedDir,
            parent_idx: Option<usize>,
            nodes: &mut Vec<FolderNode>,
            path_to_idx: &mut HashMap<String, usize>,
            categories: &mut CategoriesMap,
            heap: &mut BinaryHeap<HeapFileCandidate>,
        ) -> usize {
            let idx = nodes.len();
            path_to_idx.insert(raw.path.to_lowercase(), idx);

            for (f_idx, f) in raw.files.iter().enumerate() {
                let stat = categories.get_mut(f.category);
                stat.size += f.size;
                stat.count += 1;

                if f.size > 0 {
                    if heap.len() < TOP_FILES_LIMIT {
                        heap.push(HeapFileCandidate {
                            size: f.size,
                            dir_idx: idx,
                            file_idx: f_idx,
                        });
                    } else if let Some(min_top) = heap.peek() {
                        if f.size > min_top.size {
                            heap.pop();
                            heap.push(HeapFileCandidate {
                                size: f.size,
                                dir_idx: idx,
                                file_idx: f_idx,
                            });
                        }
                    }
                }
            }

            let children_raw = raw.children;
            nodes.push(FolderNode {
                path: raw.path,
                name: raw.name,
                parent_idx,
                sub_dirs: Vec::with_capacity(children_raw.len()),
                files: raw.files,
                size: 0,
                file_count: 0,
                dir_count: 0,
                mtime: raw.mtime,
                doc_count: 0,
                doc_bytes: 0,
                img_count: 0,
                img_bytes: 0,
                vid_count: 0,
                vid_bytes: 0,
                secret_count: 0,
                sensitivity: "none",
                sensitivity_reasons: Vec::new(),
            });

            for child in children_raw {
                let c_idx = flatten_raw(child, Some(idx), nodes, path_to_idx, categories, heap);
                nodes[idx].sub_dirs.push(c_idx);
            }

            idx
        }

        flatten_raw(
            root_raw,
            None,
            &mut nodes,
            &mut path_to_idx,
            &mut categories,
            &mut heap,
        );

        // Bottom-up aggregation in reverse index order (children always have idx > parent!)
        for idx in (0..nodes.len()).rev() {
            let mut total_size: u64 = 0;
            let mut total_files: u64 = nodes[idx].files.len() as u64;
            let mut total_dirs: u64 = nodes[idx].sub_dirs.len() as u64;
            let mut latest_mtime: u64 = nodes[idx].mtime;
            let mut doc_count: u64 = 0;
            let mut doc_bytes: u64 = 0;
            let mut img_count: u64 = 0;
            let mut img_bytes: u64 = 0;
            let mut vid_count: u64 = 0;
            let mut vid_bytes: u64 = 0;
            let mut secret_count: u64 = 0;

            for fl in &nodes[idx].files {
                total_size += fl.size;
                match fl.category {
                    Category::Documents => {
                        doc_count += 1;
                        doc_bytes += fl.size;
                    }
                    Category::Images => {
                        img_count += 1;
                        img_bytes += fl.size;
                    }
                    Category::Videos => {
                        vid_count += 1;
                        vid_bytes += fl.size;
                    }
                    _ => {}
                }
                if fl.is_secret {
                    secret_count += 1;
                }
            }

            let sub_indices = nodes[idx].sub_dirs.clone();
            for c_idx in sub_indices {
                let child = &nodes[c_idx];
                total_size += child.size;
                total_files += child.file_count;
                total_dirs += child.dir_count;
                doc_count += child.doc_count;
                doc_bytes += child.doc_bytes;
                img_count += child.img_count;
                img_bytes += child.img_bytes;
                vid_count += child.vid_count;
                vid_bytes += child.vid_bytes;
                secret_count += child.secret_count;
                if child.mtime > latest_mtime {
                    latest_mtime = child.mtime;
                }
            }

            let node = &mut nodes[idx];
            node.size = total_size;
            node.file_count = total_files;
            node.dir_count = total_dirs;
            node.mtime = latest_mtime;
            node.doc_count = doc_count;
            node.doc_bytes = doc_bytes;
            node.img_count = img_count;
            node.img_bytes = img_bytes;
            node.vid_count = vid_count;
            node.vid_bytes = vid_bytes;
            node.secret_count = secret_count;
            node.compute_sensitivity();
        }

        // Materialize sorted top_files
        let mut top_candidates: Vec<HeapFileCandidate> = heap.into_vec();
        top_candidates.sort_by(|a, b| b.size.cmp(&a.size));

        let top_files: Vec<TopFileItem> = top_candidates
            .into_iter()
            .map(|cand| {
                let dir_node = &nodes[cand.dir_idx];
                let f = &dir_node.files[cand.file_idx];
                TopFileItem {
                    name: f.name.clone(),
                    path: join_win_path(&dir_node.path, &f.name),
                    dir: dir_node.path.clone(),
                    size: f.size,
                    mtime: f.mtime,
                    category: f.category.as_str(),
                    ext: extract_ext_lower(&f.name),
                }
            })
            .collect();

        let elapsed_ms = start.elapsed().as_millis() as u64;
        let files_scanned = counters.files_scanned.load(AtomicOrdering::Relaxed);
        let dirs_scanned = counters.dirs_scanned.load(AtomicOrdering::Relaxed);
        let access_errors = counters.access_errors.load(AtomicOrdering::Relaxed);
        let total_bytes = nodes.first().map(|n| n.size).unwrap_or(0);
        let cancelled = cancel_flag.load(AtomicOrdering::Relaxed);

        // Emit final forced progress snapshot
        on_progress(ProgressEvent {
            files_scanned,
            dirs_scanned,
            total_bytes,
            access_errors,
            current_path: root_path.clone(),
            elapsed_ms,
        });

        ScanSession {
            root_path,
            cancelled,
            files_scanned,
            dirs_scanned,
            total_bytes,
            access_errors,
            elapsed_ms,
            categories,
            top_files,
            nodes,
            path_to_idx,
            removed_nodes: HashSet::new(),
        }
    }

    fn find_node_idx(&self, target_path: &str) -> Option<usize> {
        let norm = normalize_path(target_path).to_lowercase();
        self.path_to_idx
            .get(&norm)
            .copied()
            .filter(|idx| !self.removed_nodes.contains(idx))
    }

    pub fn build_summary(&self) -> SummaryPayload {
        let root_total = self
            .nodes
            .first()
            .filter(|_| !self.removed_nodes.contains(&0))
            .map(|n| n.size)
            .unwrap_or(self.total_bytes);

        SummaryPayload {
            root_path: self.root_path.clone(),
            cancelled: self.cancelled,
            total_bytes: root_total,
            files_scanned: self.files_scanned,
            dirs_scanned: self.dirs_scanned,
            access_errors: self.access_errors,
            elapsed_ms: self.elapsed_ms,
            categories: self.categories.clone(),
            top_files: self.top_files.iter().take(100).cloned().collect(),
            root_children: self.get_children(&self.root_path),
        }
    }

    pub fn get_children(&self, target_path: &str) -> Option<ChildrenPayload> {
        let idx = self.find_node_idx(target_path)?;
        let node = &self.nodes[idx];
        let root_size = self.nodes.first().map(|n| n.size).unwrap_or(0);
        let parent_size = node.size;

        let mut items: Vec<ExplorerItem> =
            Vec::with_capacity(node.sub_dirs.len() + node.files.len());

        for &c_idx in &node.sub_dirs {
            if self.removed_nodes.contains(&c_idx) {
                continue;
            }
            let child = &self.nodes[c_idx];
            let pct_parent = if parent_size > 0 {
                round_one_decimal((child.size as f64 / parent_size as f64) * 100.0)
            } else {
                0.0
            };
            let pct_root = if root_size > 0 {
                round_one_decimal((child.size as f64 / root_size as f64) * 100.0)
            } else {
                0.0
            };

            items.push(ExplorerItem::Dir {
                name: child.name.clone(),
                path: child.path.clone(),
                size: child.size,
                file_count: child.file_count,
                dir_count: child.dir_count,
                mtime: child.mtime,
                sensitivity: child.sensitivity,
                sensitivity_reasons: child.sensitivity_reasons.clone(),
                doc_count: child.doc_count,
                img_count: child.img_count,
                secret_count: child.secret_count,
                percent_of_parent: pct_parent,
                percent_of_root: pct_root,
            });
        }

        for f in &node.files {
            let pct_parent = if parent_size > 0 {
                round_one_decimal((f.size as f64 / parent_size as f64) * 100.0)
            } else {
                0.0
            };
            let pct_root = if root_size > 0 {
                round_one_decimal((f.size as f64 / root_size as f64) * 100.0)
            } else {
                0.0
            };

            items.push(ExplorerItem::File {
                name: f.name.clone(),
                path: join_win_path(&node.path, &f.name),
                size: f.size,
                mtime: f.mtime,
                category: f.category.as_str(),
                ext: extract_ext_lower(&f.name),
                percent_of_parent: pct_parent,
                percent_of_root: pct_root,
            });
        }

        items.sort_by(|a, b| b.size().cmp(&a.size()));

        let mut breadcrumbs = Vec::new();
        let mut cursor_opt = Some(idx);
        while let Some(c_idx) = cursor_opt {
            let c_node = &self.nodes[c_idx];
            breadcrumbs.push(Breadcrumb {
                name: c_node.name.clone(),
                path: c_node.path.clone(),
            });
            cursor_opt = c_node.parent_idx;
        }
        breadcrumbs.reverse();

        let parent_path = node.parent_idx.map(|p_idx| self.nodes[p_idx].path.clone());

        Some(ChildrenPayload {
            path: node.path.clone(),
            name: node.name.clone(),
            size: node.size,
            file_count: node.file_count,
            dir_count: node.dir_count,
            parent_path,
            breadcrumbs,
            items,
        })
    }

    pub fn inspect_folder(&self, target_path: &str) -> Option<FolderInspectPayload> {
        let idx = self.find_node_idx(target_path)?;
        let node = &self.nodes[idx];

        let mut sub_pairs: Vec<(usize, InspectSubDir)> = node
            .sub_dirs
            .iter()
            .copied()
            .filter(|c_idx| !self.removed_nodes.contains(c_idx))
            .map(|c_idx| {
                let c = &self.nodes[c_idx];
                (
                    c_idx,
                    InspectSubDir {
                        name: c.name.clone(),
                        size: c.size,
                        file_count: c.file_count,
                        sensitivity: c.sensitivity,
                    },
                )
            })
            .collect();

        sub_pairs.sort_by(|a, b| b.1.size.cmp(&a.1.size));

        let mut ext_map: HashMap<String, ExtensionStat> = HashMap::new();
        let mut sample_files: Vec<InspectSampleFile> = Vec::new();

        let mut collect_from = |n: &FolderNode| {
            for f in &n.files {
                let raw_ext = extract_ext_lower(&f.name);
                let ext_key = if raw_ext.is_empty() {
                    "(sin ext)".to_string()
                } else {
                    raw_ext.clone()
                };
                let entry = ext_map.entry(ext_key.clone()).or_insert(ExtensionStat {
                    ext: ext_key,
                    count: 0,
                    size: 0,
                });
                entry.count += 1;
                entry.size += f.size;

                sample_files.push(InspectSampleFile {
                    name: f.name.clone(),
                    ext: raw_ext,
                    size: f.size,
                    category: f.category.as_str(),
                });
            }
        };

        collect_from(node);
        for (sub_idx, _) in sub_pairs.iter().take(25) {
            collect_from(&self.nodes[*sub_idx]);
        }

        sample_files.sort_by(|a, b| b.size.cmp(&a.size));
        sample_files.truncate(14);

        let mut top_extensions: Vec<ExtensionStat> = ext_map.into_values().collect();
        top_extensions.sort_by(|a, b| b.size.cmp(&a.size));
        top_extensions.truncate(10);

        let top_sub_dirs: Vec<InspectSubDir> =
            sub_pairs.into_iter().take(12).map(|(_, sd)| sd).collect();

        Some(FolderInspectPayload {
            path: node.path.clone(),
            name: node.name.clone(),
            size: node.size,
            file_count: node.file_count,
            dir_count: node.dir_count,
            mtime: node.mtime,
            sensitivity: node.sensitivity,
            sensitivity_reasons: node.sensitivity_reasons.clone(),
            doc_count: node.doc_count,
            doc_bytes: node.doc_bytes,
            img_count: node.img_count,
            img_bytes: node.img_bytes,
            vid_count: node.vid_count,
            vid_bytes: node.vid_bytes,
            secret_count: node.secret_count,
            top_sub_dirs,
            sample_files,
            top_extensions,
        })
    }

    pub fn search(
        &self,
        query: &str,
        min_size_bytes: u64,
        category_filter: &str,
    ) -> Vec<SearchResultItem> {
        let q_owned = query.trim().to_lowercase();
        let q = q_owned.as_str();
        let filter_all = category_filter.is_empty() || category_filter == "all";
        let removed = &self.removed_nodes;

        let mut matches: Vec<SearchResultItem> = self
            .nodes
            .par_iter()
            .enumerate()
            .filter(|(idx, _)| !removed.contains(idx))
            .flat_map_iter(|(_, node)| {
                let dir_lower = if q.is_empty() {
                    String::new()
                } else {
                    node.path.to_lowercase()
                };
                let dir_matches_query = !q.is_empty() && dir_lower.contains(q);

                node.files.iter().filter_map(move |f| {
                    if f.size < min_size_bytes {
                        return None;
                    }
                    if !filter_all && f.category.as_str() != category_filter {
                        return None;
                    }
                    if !q.is_empty() && !dir_matches_query {
                        let full_lower = format!(r"{}\{}", dir_lower, f.name.to_lowercase());
                        if !full_lower.contains(q) {
                            return None;
                        }
                    }
                    Some(SearchResultItem {
                        item_type: "file",
                        name: f.name.clone(),
                        path: join_win_path(&node.path, &f.name),
                        dir: node.path.clone(),
                        size: f.size,
                        mtime: f.mtime,
                        category: f.category.as_str(),
                        ext: extract_ext_lower(&f.name),
                    })
                })
            })
            .collect();

        matches.sort_by(|a, b| b.size.cmp(&a.size));
        matches.truncate(MAX_SEARCH_RESULTS);
        matches
    }

    pub fn remove_node(&mut self, target_path: &str) -> RemoveNodePayload {
        let norm = normalize_path(target_path);

        // Case 1: Directory removal
        if let Some(target_idx) = self.find_node_idx(&norm) {
            let removed_size = self.nodes[target_idx].size;
            let removed_files = self.nodes[target_idx].file_count;
            let removed_dirs = self.nodes[target_idx].dir_count + 1;
            let parent_idx_opt = self.nodes[target_idx].parent_idx;

            let mut stack = vec![target_idx];
            let mut removed_dir_paths_lower: HashSet<String> = HashSet::new();

            while let Some(curr) = stack.pop() {
                if !self.removed_nodes.insert(curr) {
                    continue;
                }
                let node = &self.nodes[curr];
                removed_dir_paths_lower.insert(node.path.to_lowercase());
                for f in &node.files {
                    let stat = self.categories.get_mut(f.category);
                    stat.size = stat.size.saturating_sub(f.size);
                    stat.count = stat.count.saturating_sub(1);
                }
                for &sd in &node.sub_dirs {
                    stack.push(sd);
                }
            }

            if let Some(p_idx) = parent_idx_opt {
                self.nodes[p_idx].sub_dirs.retain(|&x| x != target_idx);
            }

            let mut cursor_opt = parent_idx_opt;
            while let Some(anc_idx) = cursor_opt {
                let anc = &mut self.nodes[anc_idx];
                anc.size = anc.size.saturating_sub(removed_size);
                anc.file_count = anc.file_count.saturating_sub(removed_files);
                anc.dir_count = anc.dir_count.saturating_sub(removed_dirs);
                cursor_opt = anc.parent_idx;
            }

            self.total_bytes = self.total_bytes.saturating_sub(removed_size);
            self.files_scanned = self.files_scanned.saturating_sub(removed_files);
            self.dirs_scanned = self.dirs_scanned.saturating_sub(removed_dirs);
            self.top_files
                .retain(|f| !removed_dir_paths_lower.contains(&f.dir.to_lowercase()));

            return RemoveNodePayload {
                removed_size,
                summary: self.build_summary(),
            };
        }

        // Case 2: File removal
        let parent_dir = Path::new(&norm)
            .parent()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();
        let file_name_lower = Path::new(&norm)
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            .unwrap_or_default();

        if let Some(p_idx) = self.find_node_idx(&parent_dir) {
            if let Some(pos) = self.nodes[p_idx]
                .files
                .iter()
                .position(|f| f.name.to_lowercase() == file_name_lower)
            {
                let file = self.nodes[p_idx].files.remove(pos);
                let stat = self.categories.get_mut(file.category);
                stat.size = stat.size.saturating_sub(file.size);
                stat.count = stat.count.saturating_sub(1);

                let mut cursor_opt = Some(p_idx);
                while let Some(anc_idx) = cursor_opt {
                    let anc = &mut self.nodes[anc_idx];
                    anc.size = anc.size.saturating_sub(file.size);
                    anc.file_count = anc.file_count.saturating_sub(1);
                    cursor_opt = anc.parent_idx;
                }

                self.total_bytes = self.total_bytes.saturating_sub(file.size);
                self.files_scanned = self.files_scanned.saturating_sub(1);
                let norm_lower = norm.to_lowercase();
                self.top_files
                    .retain(|f| normalize_path(&f.path).to_lowercase() != norm_lower);

                return RemoveNodePayload {
                    removed_size: file.size,
                    summary: self.build_summary(),
                };
            }
        }

        RemoveNodePayload {
            removed_size: 0,
            summary: self.build_summary(),
        }
    }
}

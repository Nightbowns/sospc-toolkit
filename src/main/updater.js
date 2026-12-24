const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { spawn } = require('child_process');
const { shell } = require('electron');

const GITHUB_REPO = 'Nightbowns/sospc-toolkit';
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

function parseSemver(verStr) {
  const clean = String(verStr || '')
    .trim()
    .replace(/^v/i, '');
  const [mainPart, prePart = ''] = clean.split('-');
  const nums = mainPart.split('.').map((n) => parseInt(n, 10) || 0);
  return {
    major: nums[0] || 0,
    minor: nums[1] || 0,
    patch: nums[2] || 0,
    pre: prePart.toLowerCase()
  };
}

function isNewerVersion(remoteVer, localVer) {
  const r = parseSemver(remoteVer);
  const l = parseSemver(localVer);
  if (r.major !== l.major) return r.major > l.major;
  if (r.minor !== l.minor) return r.minor > l.minor;
  if (r.patch !== l.patch) return r.patch > l.patch;
  // Same numeric version: stable (no prerelease) beats beta/alpha
  if (!r.pre && l.pre) return true;
  if (r.pre && !l.pre) return false;
  return r.pre > l.pre;
}

function pickMatchingAsset(assets, { edition, isPortable }) {
  const list = Array.isArray(assets) ? assets : [];
  const exeAssets = list.filter((a) => /\.exe$/i.test(String(a?.name || '')) && a?.browser_download_url);
  if (!exeAssets.length) return null;

  if (edition === 'client') {
    return (
      exeAssets.find((a) => /asistencia/i.test(a.name)) ||
      exeAssets.find((a) => /client/i.test(a.name)) ||
      exeAssets.find((a) => /portable/i.test(a.name)) ||
      exeAssets[0]
    );
  }

  if (!isPortable) {
    return (
      exeAssets.find((a) => /master.*setup/i.test(a.name)) ||
      exeAssets.find((a) => /setup/i.test(a.name)) ||
      exeAssets.find((a) => /master.*portable/i.test(a.name)) ||
      exeAssets[0]
    );
  }

  return (
    exeAssets.find((a) => /master.*portable/i.test(a.name)) ||
    exeAssets.find((a) => /toolkit.*portable/i.test(a.name)) ||
    exeAssets.find((a) => /portable/i.test(a.name) && !/asistencia/i.test(a.name)) ||
    exeAssets[0]
  );
}

function downloadWithRedirects(url, destPath, onProgress) {
  return new Promise((resolve, reject) => {
    const request = (currentUrl, redirectsLeft) => {
      if (redirectsLeft <= 0) {
        reject(new Error('Demasiadas redirecciones al descargar la actualización.'));
        return;
      }
      https
        .get(
          currentUrl,
          {
            headers: {
              'User-Agent': 'SOSPC-Toolkit-Updater/3.2',
              Accept: 'application/octet-stream'
            }
          },
          (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
              res.resume();
              const nextUrl = new URL(res.headers.location, currentUrl).toString();
              request(nextUrl, redirectsLeft - 1);
              return;
            }
            if (res.statusCode !== 200) {
              res.resume();
              reject(new Error(`Error HTTP ${res.statusCode} al descargar la nueva versión.`));
              return;
            }

            const total = Number(res.headers['content-length']) || 0;
            let received = 0;
            let lastPct = -1;
            fs.mkdirSync(path.dirname(destPath), { recursive: true });
            const tmpPath = `${destPath}.part`;
            const out = fs.createWriteStream(tmpPath);

            res.on('data', (chunk) => {
              received += chunk.length;
              if (total > 0 && onProgress) {
                const pct = Math.min(99, Math.round((received / total) * 100));
                if (pct !== lastPct) {
                  lastPct = pct;
                  onProgress({ percent: pct, receivedBytes: received, totalBytes: total });
                }
              }
            });

            res.pipe(out);

            out.on('finish', () => {
              out.close(() => {
                try {
                  if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
                  fs.renameSync(tmpPath, destPath);
                  onProgress?.({ percent: 100, receivedBytes: received, totalBytes: total || received });
                  resolve(destPath);
                } catch (err) {
                  reject(err);
                }
              });
            });

            out.on('error', (err) => {
              try { fs.unlinkSync(tmpPath); } catch {}
              reject(err);
            });
          }
        )
        .on('error', reject);
    };

    request(url, 8);
  });
}

class AppUpdater {
  constructor({ currentVersion, edition, isPortable, portableExePath }) {
    this.currentVersion = currentVersion || '3.2.0-beta';
    this.edition = edition || 'master';
    this.isPortable = Boolean(isPortable);
    this.portableExePath = portableExePath || '';
    this.downloading = false;
  }

  async checkForUpdates() {
    const res = await fetch(LATEST_RELEASE_API, {
      headers: {
        'User-Agent': `SOSPC-Toolkit/${this.currentVersion}`,
        Accept: 'application/vnd.github+json'
      },
      signal: AbortSignal.timeout(9000)
    });

    if (!res.ok) {
      throw new Error(`No se pudo consultar GitHub Releases (HTTP ${res.status}).`);
    }

    const release = await res.json();
    const latestTag = String(release?.tag_name || '').trim();
    const latestVersion = latestTag.replace(/^v/i, '');
    const updateAvailable = Boolean(latestVersion && isNewerVersion(latestVersion, this.currentVersion));
    const asset = pickMatchingAsset(release?.assets || [], {
      edition: this.edition,
      isPortable: this.isPortable
    });

    return {
      currentVersion: this.currentVersion,
      latestVersion: latestVersion || this.currentVersion,
      latestTag,
      updateAvailable,
      releaseName: release?.name || latestTag,
      releaseNotes: String(release?.body || '').slice(0, 1200),
      releaseUrl: release?.html_url || `https://github.com/${GITHUB_REPO}/releases`,
      publishedAt: release?.published_at || '',
      asset: asset
        ? {
            name: asset.name,
            size: Number(asset.size) || 0,
            downloadUrl: asset.browser_download_url
          }
        : null
    };
  }

  async downloadAndApplyUpdate({ downloadUrl, assetName }, onProgress, onQuitRequested) {
    if (this.downloading) {
      throw new Error('Ya hay una descarga de actualización en curso.');
    }
    if (!downloadUrl || !/^https:\/\//i.test(downloadUrl)) {
      throw new Error('Enlace de descarga inválido.');
    }

    this.downloading = true;
    try {
      const safeName = path.basename(String(assetName || 'SOSPC-Update.exe')).replace(/[^a-zA-Z0-9._-]/g, '_');
      const updateDir = path.join(os.tmpdir(), 'SOSPC-Toolkit-Updates');
      const destFile = path.join(updateDir, safeName);

      await downloadWithRedirects(downloadUrl, destFile, onProgress);

      const isSetupInstaller = /setup/i.test(safeName);

      if (isSetupInstaller || !this.isPortable || !this.portableExePath) {
        // Use ShellExecute (shell.openPath) so Windows cleanly triggers UAC for Setup.exe (avoids EACCES from CreateProcess!)
        const openErr = await shell.openPath(destFile);
        if (openErr) {
          const ps = `Start-Process -FilePath '${destFile.replace(/'/g, "''")}' -Verb RunAs`;
          const elev = spawn(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
            { detached: true, windowsHide: true, stdio: 'ignore' }
          );
          elev.on('error', () => {});
          elev.unref();
        }
        setTimeout(() => onQuitRequested?.(), 600);
        return { launched: true, mode: isSetupInstaller ? 'installer' : 'direct', filePath: destFile };
      }

      // True 1-click self-update for Portable .exe: wait for current PID -> replace old .exe -> relaunch!
      const scriptPath = path.join(updateDir, 'apply-portable-update.ps1');
      const targetExe = this.portableExePath;
      const targetDir = path.dirname(targetExe);
      const finalNewPath = path.join(targetDir, safeName);

      const psScript = [
        `$oldPid = ${process.pid}`,
        `for ($i = 0; $i -lt 40; $i++) {`,
        `  if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }`,
        `  Start-Sleep -Milliseconds 250`,
        `}`,
        `Start-Sleep -Milliseconds 400`,
        `$src = '${destFile.replace(/'/g, "''")}'`,
        `$dst = '${finalNewPath.replace(/'/g, "''")}'`,
        `$old = '${targetExe.replace(/'/g, "''")}'`,
        `Copy-Item -Force $src $dst`,
        `if (($old.ToLower() -ne $dst.ToLower()) -and (Test-Path $old)) {`,
        `  Remove-Item -Force $old -ErrorAction SilentlyContinue`,
        `}`,
        `Start-Process -FilePath $dst`
      ].join('\r\n');

      fs.writeFileSync(scriptPath, psScript, 'utf8');
      const updaterProc = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
        { detached: true, windowsHide: true, stdio: 'ignore' }
      );
      updaterProc.unref();

      setTimeout(() => onQuitRequested?.(), 400);
      return { launched: true, mode: 'portable-self-replace', filePath: finalNewPath };
    } finally {
      this.downloading = false;
    }
  }
}

module.exports = { AppUpdater, isNewerVersion };

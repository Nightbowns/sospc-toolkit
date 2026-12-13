const { spawn } = require('child_process');
const { resolveNativeBinary } = require('./native-bin');

/**
 * Native Rust Win32 SendInput helper (sospc-native.exe input) for zero-PowerShell,
 * DPI-aware, sub-millisecond mouse & keyboard injection, with automatic PowerShell fallback.
 */
class RemoteInputInjector {
  constructor() {
    this.proc = null;
    this.ready = false;
    this.engine = 'none';
  }

  start() {
    if (this.proc) return;

    const nativeBin = resolveNativeBinary();
    if (nativeBin) {
      try {
        this._spawnNative(nativeBin);
        return;
      } catch {}
    }

    this._spawnPowerShellFallback();
  }

  _spawnNative(nativeBin) {
    this.engine = 'rust';
    this.proc = spawn(nativeBin, ['input'], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    this.proc.stdout.on('data', (buf) => {
      if (buf.toString().includes('READY')) {
        this.ready = true;
      }
    });

    this.proc.on('error', () => {
      this.proc = null;
      this.ready = false;
      this._spawnPowerShellFallback();
    });

    this.proc.on('exit', () => {
      this.proc = null;
      this.ready = false;
    });
  }

  _spawnPowerShellFallback() {
    this.engine = 'powershell';

    const psCode = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class SospcInput {
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;

    public const uint INPUT_KEYBOARD = 1;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint KEYEVENTF_UNICODE = 0x0004;

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT {
        public uint type;
        public InputUnion u;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT {
        public int dx; public int dy; public uint mouseData;
        public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT {
        public ushort wVk; public ushort wScan; public uint dwFlags;
        public uint time; public IntPtr dwExtraInfo;
    }

    public static void MoveNorm(double nx, double ny) {
        int w = GetSystemMetrics(0);
        int h = GetSystemMetrics(1);
        int x = (int)Math.Round(Math.Max(0.0, Math.Min(1.0, nx)) * (w - 1));
        int y = (int)Math.Round(Math.Max(0.0, Math.Min(1.0, ny)) * (h - 1));
        SetCursorPos(x, y);
    }

    public static void MouseBtn(string btn, bool down) {
        uint flag = 0;
        if (btn == "left") flag = down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP;
        else if (btn == "right") flag = down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP;
        else if (btn == "middle") flag = down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP;
        if (flag != 0) mouse_event(flag, 0, 0, 0, UIntPtr.Zero);
    }

    public static void Wheel(int delta) {
        mouse_event(MOUSEEVENTF_WHEEL, 0, 0, delta, UIntPtr.Zero);
    }

    public static void KeyVk(ushort vk, bool down) {
        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_KEYBOARD;
        inp[0].u.ki.wVk = vk;
        inp[0].u.ki.dwFlags = down ? 0 : KEYEVENTF_KEYUP;
        SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void TypeChar(char ch) {
        INPUT[] inp = new INPUT[2];
        inp[0].type = INPUT_KEYBOARD;
        inp[0].u.ki.wScan = (ushort)ch;
        inp[0].u.ki.dwFlags = KEYEVENTF_UNICODE;
        inp[1].type = INPUT_KEYBOARD;
        inp[1].u.ki.wScan = (ushort)ch;
        inp[1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
        SendInput(2, inp, Marshal.SizeOf(typeof(INPUT)));
    }
}
"@
[Console]::Out.WriteLine("READY")
[Console]::Out.Flush()
while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    if ($line.Length -eq 0) { continue }
    try {
        $cmd = $line | ConvertFrom-Json
        switch ($cmd.t) {
            "move" { [SospcInput]::MoveNorm([double]$cmd.x, [double]$cmd.y) }
            "down" {
                [SospcInput]::MoveNorm([double]$cmd.x, [double]$cmd.y)
                [SospcInput]::MouseBtn([string]$cmd.b, $true)
            }
            "up" {
                [SospcInput]::MoveNorm([double]$cmd.x, [double]$cmd.y)
                [SospcInput]::MouseBtn([string]$cmd.b, $false)
            }
            "wheel" { [SospcInput]::Wheel([int]$cmd.d) }
            "key" { [SospcInput]::KeyVk([uint16]$cmd.vk, [bool]$cmd.down) }
            "char" {
                $s = [string]$cmd.c
                if ($s.Length -gt 0) { [SospcInput]::TypeChar($s[0]) }
            }
        }
    } catch {}
}
`;

    this.proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCode],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    );

    this.proc.stdout.on('data', (buf) => {
      if (buf.toString().includes('READY')) {
        this.ready = true;
      }
    });

    this.proc.on('exit', () => {
      this.proc = null;
      this.ready = false;
    });
  }

  send(cmdObj) {
    if (!this.proc || !this.proc.stdin.writable) return;
    try {
      this.proc.stdin.write(JSON.stringify(cmdObj) + '\n');
    } catch {}
  }

  stop() {
    if (this.proc) {
      try {
        this.proc.stdin.end();
        this.proc.kill();
      } catch {}
      this.proc = null;
      this.ready = false;
    }
  }
}

module.exports = { RemoteInputInjector };

"""
端到端验证卸载向导的「选择要保留的数据」页。

流程：
  1. 静默安装安装包到临时目录，并补写 HKCU 的 InstallLocation
     （静默安装不会写 HKLM，卸载器读不到安装路径会直接退出）
  2. 启动卸载器，枚举其窗口
  3. 点击「下一步」，进入保留数据勾选页
  4. 校验三个复选框文案是否出现

用法：
    python docs/verify-uninstall-e2e.py [安装包路径]

注意：NSIS 卸载器会把自身复制到临时目录再运行，进程 PID 会变，
所以这里按进程名（Un_*）而不是启动 PID 匹配窗口。
"""

import os
import subprocess
import sys

TEMP = os.environ.get("TEMP", r"C:\Users\chenzx\AppData\Local\Temp")
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INSTALL_DIR = r"D:\eserver-e2e-v8"
DEFAULT_SETUP = r"D:\eserver-final8\EServer-4.8.6-setup.exe"

EXPECT = [
    "选择要保留的数据",
    "保留网站与服务配置",
    "保留数据库数据",
    "保留网站文件与软件设置",
]

# 枚举窗口 -> 点“下一步” -> 再枚举，全程在同一个 PowerShell 进程内完成
PS_SCRIPT = r'''
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class Ui {
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, EnumWindowsProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  public delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
  public static List<uint> Pids = new List<uint>();
  public static List<string> T = new List<string>();

  public static void Collect() {
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (!Pids.Contains(pid)) return true;
      if (!IsWindowVisible(h)) return true;
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      var t = new StringBuilder(2048); GetWindowText(h, t, 2048);
      T.Add("WIN[" + c + "] pid=" + pid + " " + t);
      EnumChildWindows(h, (h2, l2) => {
        var t2 = new StringBuilder(2048); GetWindowText(h2, t2, 2048);
        var c2 = new StringBuilder(256); GetClassName(h2, c2, 256);
        string x = t2.ToString();
        if (x.Length > 0) T.Add("  [" + c2 + "] " + x);
        return true;
      }, IntPtr.Zero);
      return true;
    }, IntPtr.Zero);
  }

  // 按文本点击“下一步”按钮
  public static void ClickNext() {
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (!Pids.Contains(pid)) return true;
      if (!IsWindowVisible(h)) return true;
      EnumChildWindows(h, (h2, l2) => {
        var t2 = new StringBuilder(512); GetWindowText(h2, t2, 512);
        if (t2.ToString().Contains("下一步")) {
          SendMessage(h2, 0x00F5, IntPtr.Zero, IntPtr.Zero);   // BM_CLICK
          T.Add("CLICKED next button");
        }
        return true;
      }, IntPtr.Zero);
      return true;
    }, IntPtr.Zero);
  }
}
'@
Get-Process | Where-Object { $_.ProcessName -like 'Un*' } | ForEach-Object {
  [Ui]::Pids.Add([uint32]$_.Id)
}
if ([Ui]::Pids.Count -eq 0) { "NO UNINSTALLER PROCESS"; exit 1 }
[Ui]::Collect();
"--- 首屏 ---";
[Ui]::T | ForEach-Object { $_ };
[Ui]::T.Clear();
[Ui]::ClickNext();
Start-Sleep -Seconds 2;
"--- 点击下一步后 ---";
[Ui]::Collect();
[Ui]::T | ForEach-Object { $_ };
'''


def run_ps(script, timeout=120):
    r = subprocess.run(["powershell", "-NoProfile", "-Command", script],
                       capture_output=True, timeout=timeout)
    out = r.stdout.decode("utf-8", errors="replace")
    if not out.strip():
        out = r.stdout.decode("gbk", errors="replace")
    return out


def main():
    setup = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SETUP
    if not os.path.exists(setup):
        raise SystemExit(f"缺少安装包 {setup}")

    print("安装中 ...")
    subprocess.run(["cmd", "/c", setup, "/S", f"/D={INSTALL_DIR}"],
                   capture_output=True, timeout=900)
    uninstaller = os.path.join(INSTALL_DIR, "Uninstall EServer.exe")
    if not os.path.exists(uninstaller):
        raise SystemExit("卸载器未生成")

    # 静默安装不写 HKLM，卸载器读不到安装路径会直接退出，补一个 HKCU 项
    subprocess.run(["powershell", "-NoProfile", "-Command",
                    "New-Item -Path 'HKCU:\\Software\\net.XianYun.EServer' -Force | Out-Null; "
                    f"Set-ItemProperty -Path 'HKCU:\\Software\\net.XianYun.EServer' "
                    f"-Name 'InstallLocation' -Value '{INSTALL_DIR}'"],
                   capture_output=True, timeout=60)

    ps = (f"$p = Start-Process -FilePath '{uninstaller}' -WorkingDirectory '{INSTALL_DIR}' -PassThru; "
          "Start-Sleep -Milliseconds 1500;")
    subprocess.Popen(["powershell", "-NoProfile", "-Command", ps])
    import time
    time.sleep(4)

    out = run_ps(PS_SCRIPT)
    print(out)

    missing = [e for e in EXPECT if e not in out]
    if missing:
        print("[FAIL] 页面上未找到: " + ", ".join(missing))
        sys.exit(1)
    print("[OK] 保留数据页正常显示，3 个复选框文案全部命中")


if __name__ == "__main__":
    main()

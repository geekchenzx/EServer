"""
卸载保留数据功能的回归验证脚本。

验证 build/eserverUninstaller.nsh 中「保留数据」选项页的删除逻辑在四种勾选组合下的行为：
  1. 三项全保留   -> 只删程序文件，core 下数据全留
  2. 三项全不保留 -> 整个安装目录删除（与旧版行为一致）
  3. 只保留配置   -> 只留 core\\etc
  4. 只保留数据库 -> 只留 core\\database

重点回归点：core\\childApp\\nginx\\conf 是指向 core\\etc\\nginx\\conf 的目录联接，
NSIS 的 RMDir /r 会跟随联接删除目标内容，因此删除前必须先把 core\\etc 移走。

用法：
    python docs/verify-uninstall-keep-data.py

依赖：本机已缓存 NSIS（electron-builder 的 nsis-3.0.4.1）。
"""

import os
import shutil
import subprocess
import sys
import tempfile

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UNINSTALLER_NSH = os.path.join(REPO_ROOT, "build", "eserverUninstaller.nsh")

# electron-builder 缓存的 NSIS 编译器
NSIS_CANDIDATES = [
    os.path.join(
        os.environ.get("LOCALAPPDATA", ""),
        "electron-builder", "Cache", "nsis", "nsis-3.0.4.1", "Bin", "makensis.exe",
    ),
    os.path.join(
        os.environ.get("LOCALAPPDATA", ""),
        "electron-builder", "Cache", "nsis", "nsis-3.0.4.1", "mac", "makensis",
    ),
]

# 模拟安装目录
BASE = os.path.join(tempfile.gettempdir(), "eserver_keepdata_test")
WORKDIR = os.path.join(tempfile.gettempdir(), "eserver_keepdata_work")

# 三个勾选项与其对应保留的数据项（相对 core 目录）
KEEP_ITEMS = {
    "config": ["etc"],
    "database": ["database"],
    "website": ["www", "custom", "settings.json"],
}


def find_nsis():
    for path in NSIS_CANDIDATES:
        if os.path.exists(path):
            return path
    raise SystemExit(
        "未找到 makensis.exe，请先运行一次 npm run build:win 让 electron-builder 缓存 NSIS"
    )


def build_tree():
    """构造模拟 EServer 安装目录"""
    if os.path.exists(BASE):
        shutil.rmtree(BASE, ignore_errors=True)
    core = os.path.join(BASE, "core")
    os.makedirs(core)

    # 安装根目录下的程序文件
    os.makedirs(os.path.join(BASE, "resources"))
    os.makedirs(os.path.join(BASE, "locales"))
    for rel in ("EServer.exe", "Uninstall EServer.exe",
                os.path.join("locales", "en-US.pak"),
                os.path.join("resources", "app.asar")):
        with open(os.path.join(BASE, rel), "w") as f:
            f.write("x")

    # core 下的程序子目录
    for d in ("config", "initFiles", "script", "update", "childApp",
              "bin", "temp", "downloads"):
        os.makedirs(os.path.join(core, d), exist_ok=True)
    with open(os.path.join(core, "init.txt"), "w") as f:
        f.write("x")

    # core\etc ：用户配置（Nginx 网站配置、SSL、伪静态、PHP/MySQL 配置）
    etc = os.path.join(core, "etc")
    os.makedirs(os.path.join(etc, "nginx", "conf", "vhosts"))
    os.makedirs(os.path.join(etc, "php-8.2"))
    os.makedirs(os.path.join(etc, "mysql-8.0"))
    for rel in (os.path.join("nginx", "conf", "nginx.conf"),
                os.path.join("nginx", "conf", "vhosts", "site_80.conf"),
                os.path.join("php-8.2", "php.ini"),
                os.path.join("mysql-8.0", "my.ini")):
        with open(os.path.join(etc, rel), "w") as f:
            f.write("x")

    # core\childApp\nginx\conf -> core\etc\nginx\conf （目录联接，关键风险点）
    nginx_dir = os.path.join(core, "childApp", "nginx")
    os.makedirs(nginx_dir, exist_ok=True)
    link = os.path.join(nginx_dir, "conf")
    if os.path.exists(link):
        os.remove(link)
    subprocess.run(
        ["cmd", "/c", "mklink", "/J", link, os.path.join(etc, "nginx", "conf")],
        check=True, capture_output=True,
    )

    # core\database ：MySQL 数据目录
    db = os.path.join(core, "database", "mysql-8.0-data")
    os.makedirs(db)
    with open(os.path.join(db, "ibdata1"), "w") as f:
        f.write("data")

    # core\www ：网站文件
    www = os.path.join(core, "www", "localhost")
    os.makedirs(www)
    with open(os.path.join(www, "index.php"), "w") as f:
        f.write("<?php")

    # core\custom ：自定义服务配置
    os.makedirs(os.path.join(core, "custom", "childApp"))
    with open(os.path.join(core, "custom", "childApp", "childApp.json"), "w") as f:
        f.write("[]")

    # core\settings.json ：软件设置
    with open(os.path.join(core, "settings.json"), "w") as f:
        f.write('{"Language":"zh"}')

    # 空目录（验证删除逻辑能清掉空目录）
    os.makedirs(os.path.join(BASE, "empty_dir"))
    os.makedirs(os.path.join(core, "empty_dir"))


def snapshot():
    """返回当前剩余内容清单"""
    items = []
    for root, dirs, files in os.walk(BASE):
        rel = os.path.relpath(root, BASE)
        rel = "" if rel == "." else rel
        for d in dirs:
            items.append((rel + "/" + d).replace("\\", "/"))
        for f in files:
            items.append((rel + "/" + f).replace("\\", "/"))
    return sorted(items)


def write_harness(path):
    """生成测试用 NSIS 脚本：删除逻辑以宏形式在安装器 Section 中执行"""
    script = f'''; 由 verify-uninstall-keep-data.py 生成，勿手工修改
!define INSTALL_REGISTRY_KEY "Software\\EServerKeepDataTest"
!define APP_GUID "{{EServerKeepDataTest-GUID}}"

!include "LogicLib.nsh"
!include "nsDialogs.nsh"

!ifdef TEST_KEEP_CFG
  !define TEST_KEEP_CFG_VAL "${{TEST_KEEP_CFG}}"
!else
  !define TEST_KEEP_CFG_VAL ""
!endif
!ifdef TEST_KEEP_DB
  !define TEST_KEEP_DB_VAL "${{TEST_KEEP_DB}}"
!else
  !define TEST_KEEP_DB_VAL ""
!endif
!ifdef TEST_KEEP_WEB
  !define TEST_KEEP_WEB_VAL "${{TEST_KEEP_WEB}}"
!else
  !define TEST_KEEP_WEB_VAL ""
!endif

Name "EServerKeepDataTest"
OutFile "keepdata_test.exe"
InstallDir "$LOCALAPPDATA\\Temp\\eserver_keepdata_test"
RequestExecutionLevel user

!include "{UNINSTALLER_NSH.replace(os.sep, chr(92))}"

Section "install"
  ; 模拟用户在选项页上的勾选结果
  ${{If}} "${{TEST_KEEP_CFG_VAL}}" != ""
    StrCpy $keepDataConfig "${{TEST_KEEP_CFG_VAL}}"
  ${{EndIf}}
  ${{If}} "${{TEST_KEEP_DB_VAL}}" != ""
    StrCpy $keepDataDatabase "${{TEST_KEEP_DB_VAL}}"
  ${{EndIf}}
  ${{If}} "${{TEST_KEEP_WEB_VAL}}" != ""
    StrCpy $keepDataWebsite "${{TEST_KEEP_WEB_VAL}}"
  ${{EndIf}}

  !insertmacro EServerRemoveFilesImpl
SectionEnd
'''
    with open(path, "w", encoding="utf-8") as f:
        f.write(script)


def run_case(nsis, name, cfg, db, web):
    build_tree()
    if os.path.exists(WORKDIR):
        shutil.rmtree(WORKDIR, ignore_errors=True)
    os.makedirs(WORKDIR)
    harness = os.path.join(WORKDIR, "keepdata_test.nsi")
    write_harness(harness)

    subprocess.run(
        [nsis, "-INPUTCHARSET", "UTF8", "-XUnicode true",
         f"-DTEST_KEEP_CFG={cfg}", f"-DTEST_KEEP_DB={db}", f"-DTEST_KEEP_WEB={web}",
         harness],
        check=True, capture_output=True,
    )
    subprocess.run(
        [os.path.join(WORKDIR, "keepdata_test.exe"), "/S"],
        capture_output=True, cwd=WORKDIR,
    )
    remaining = snapshot()
    print(f"=== {name} ===")
    if not remaining:
        print("  (安装目录已完全删除)")
    for item in remaining:
        print("  " + item)
    print()
    return remaining


def check(name, remaining, expect_keep, checked_keys, expect_full_delete=False):
    """校验结果是否符合预期。
    expect_keep：期望保留的数据项（相对 core 目录）
    checked_keys：被勾选的勾选项键名（config/database/website）
    """
    problems = []
    if expect_full_delete:
        if remaining:
            problems.append(f"期望整个安装目录被删除，实际还剩 {len(remaining)} 项")
        return problems

    # 期望保留的项必须还在
    for item in expect_keep:
        target = "core/" + item
        if not any(r == target or r.startswith(target + "/") for r in remaining):
            problems.append(f"期望保留 {target}，实际没有")

    # 未勾选保留的项必须已删除
    for key, items in KEEP_ITEMS.items():
        if key in checked_keys:
            continue
        for item in items:
            target = "core/" + item
            if any(r == target or r.startswith(target + "/") for r in remaining):
                problems.append(f"期望删除 {target}，实际还在")

    # 程序文件不应该残留（core 目录本身是数据根目录，允许保留）
    for item in remaining:
        head = item.lstrip("/").split("/")[0]
        if head != "core":
            problems.append(f"程序文件未清理干净：{item}")

    return problems


def main():
    nsis = find_nsis()
    if not os.path.exists(UNINSTALLER_NSH):
        raise SystemExit(f"找不到 {UNINSTALLER_NSH}")

    cases = [
        # 名称, 配置勾选, 数据库勾选, 网站勾选, 期望保留的数据项, 是否期望整体删除
        ("三项全保留", "1", "1", "1",
         ["etc", "database", "www", "custom", "settings.json"], False),
        ("三项全不保留", "0", "0", "0", [], True),
        ("只保留配置", "1", "0", "0", ["etc"], False),
        ("只保留数据库", "0", "1", "0", ["database"], False),
    ]

    failed = 0
    for name, cfg, db, web, expect_keep, full_delete in cases:
        remaining = run_case(nsis, name, cfg, db, web)
        # 勾选中的项对应的键名，用于判断哪些项不应被删除
        checked_keys = [k for k, v in (("config", cfg), ("database", db), ("website", web)) if v == "1"]
        problems = check(name, remaining, expect_keep, checked_keys, full_delete)
        if problems:
            failed += 1
            print("  [FAIL]")
            for p in problems:
                print("    - " + p)
        else:
            print("  [OK]")
        print()

    if failed:
        raise SystemExit(f"{failed} 个场景未通过")
    print("全部场景通过")


if __name__ == "__main__":
    sys.exit(main())

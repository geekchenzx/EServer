!macro preInit
    # electron win自定义安装路径完美版，看似简短，实则本人研究多日，深入学习了nsis。复制使用此代码，还请给项目点个星星，谢谢。
    Var /GLOBAL installDir
	SetRegView 64
    ReadRegStr $installDir HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $installDir == ""
        WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\EServer"
    ${endif}

    ReadRegStr $installDir HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $installDir == ""
         WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\EServer"
    ${endif}

	# SetRegView 32 almost ...
!macroend

; ---------------------------------------------------------------------------
; 卸载时保留数据
;
; 卸载向导中提供 3 个默认全选的复选框：
;   1. 网站与服务配置  -> core\etc（Nginx 网站配置、SSL 证书、伪静态、PHP/MySQL/Redis 配置）
;   2. 数据库数据      -> core\database（MySQL 数据目录）
;   3. 网站文件与设置  -> core\www、core\settings.json、core\custom
;
; 三项全部取消勾选时，行为与旧版一致：整个安装目录被删除。
; 只要有一项勾选，就只删除程序文件，保留选中的数据目录。
;
; 实现细节见 uninstaller.nsh。
; ---------------------------------------------------------------------------

; 只在卸载器构建中引入：eserverUninstaller.nsh 里含 Function un.* 卸载器代码，
; 安装器构建引入会触发 NSIS 警告 6020（electron-builder 默认 -WX 警告即错误）。
;
; 文件名不能叫 uninstaller.nsh：makensis 的工作目录是 electron-builder 的
; templates/nsis，同名文件会先命中它，导致引入 electron-builder 自己的卸载脚本。
!ifdef BUILD_UNINSTALLER
  !include "eserverUninstaller.nsh"
!endif

!macro customRemoveFiles
    ${if} ${isUpdated}
        !insertmacro quitSuccess
    ${else}
        !insertmacro EServerRemoveFiles
    ${endIf}
!macroend

!macro customUnWelcomePage
  !insertmacro EServerKeepDataPage
!macroend

; MUI2 在欢迎页对话框创建完毕、尚未显示时调用 SHOW 钩子，
; 离开页面时调用 LEAVE 钩子，正好用于追加复选框和读取勾选状态。
; 钩子名是通用的 MUI_PAGE_CUSTOMFUNCTION_SHOW / _LEAVE（不带页面名后缀），
; 但它们在安装器构建里也会被 MUI2 的安装器页面调用，
; 而回调是 un.* 卸载器函数，所以只在卸载器构建里定义。
!ifdef BUILD_UNINSTALLER
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW "un.keepDataPageShow"
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE "un.keepDataPageLeave"
!endif

; ---------------------------------------------------------------------------
; 卸载器提权时机
;
; electron-builder 的 installer.nsi 在 BUILD_UNINSTALLER 分支把 RequestExecutionLevel
; 写成 user（第 13-21 行），卸载器因此以普通权限启动，再由 multiUser.nsh 的
; UAC_RunElevated 在运行时提权。
;
; 但 NSIS 卸载器启动时会把自身复制到 %TEMP%\~nsu.tmp\Un_A.exe 再运行，
; 提权发生在复制之后，于是 UAC 弹窗显示的是临时副本名 Un_A.exe，
; 而不是安装目录里的 Uninstall EServer.exe。
;
; customHeader 钩子在 installer.nsi 第 38-40 行展开，位于上面那段
; RequestExecutionLevel 之后；NSIS 允许重复声明，后写的覆盖先写的
; （实测：user 后跟 admin，最终 manifest 为 requireAdministrator）。
; 这里把卸载器改成管理员级，Windows 会在启动原始 Uninstall EServer.exe
; 时就弹 UAC（显示正确名字），之后的临时副本继承管理员权限，
; multiUser.nsh 的 UAC_RunElevated 判断 UAC_IsAdmin 为真直接跳过，不会二次弹窗。
;
; 只在卸载器构建里改：安装包自身（perMachine）本来就是 admin。
!macro customHeader
  !ifdef BUILD_UNINSTALLER
    RequestExecutionLevel admin
  !endif
!macroend

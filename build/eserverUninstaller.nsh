; ---------------------------------------------------------------------------
; 卸载相关的代码
;
; 在卸载向导的欢迎页上追加三个「保留数据」复选框：
;   1. 网站与服务配置  -> core\etc（Nginx 网站配置、SSL 证书、伪静态、PHP/MySQL/Redis 配置）
;   2. 数据库数据      -> core\database（MySQL 数据目录）
;   3. 网站文件与设置  -> core\www、core\settings.json、core\custom
;
; 三项全部取消勾选时，行为与旧版一致：整个安装目录被删除。
; 只要有一项勾选，就只删除程序文件，保留选中的数据目录。
;
; 实现方式：复用 MUI2 的卸载欢迎页（PageEx un.custom）。
; 不能自己再声明一个 PageEx un.custom —— NSIS 3 的卸载器里同类型页面
; 只会显示第一个，后面声明的会被静默跳过，而 MUI2 的完成页也占用该类型。
; MUI2 在 nsDialogs::Show 之前会调用 MUI_PAGE_FUNCTION_CUSTOM SHOW 钩子，
; 那里对话框已创建但尚未显示，正适合追加控件。
;
; 删除逻辑全部写成宏（而非 un.* 函数），
; 这样在安装器与卸载器两种构建下都能编译，也能独立验证。
; ---------------------------------------------------------------------------

!include "nsDialogs.nsh"
!include "LogicLib.nsh"

; 数据目录名（相对 $INSTDIR\core）
!define ESERVER_CORE_DIR      "core"
!define ESERVER_ETC_DIR       "etc"
!define ESERVER_DATABASE_DIR  "database"
!define ESERVER_WWW_DIR       "www"
!define ESERVER_CUSTOM_DIR    "custom"
!define ESERVER_SETTINGS_FILE "settings.json"

; core\etc 移走后的临时名
!define ESERVER_ETC_TMP       "etc.__eserver_keep__"

Var /GLOBAL keepDataConfig
Var /GLOBAL keepDataDatabase
Var /GLOBAL keepDataWebsite

; 空=未处理 1=已追加控件待读取 2=已读取
Var /GLOBAL keepDataState

Var /GLOBAL keepDataConfigCtl
Var /GLOBAL keepDataDatabaseCtl
Var /GLOBAL keepDataWebsiteCtl

Var /GLOBAL findHandle
Var /GLOBAL findName

; ---------------------------------------------------------------------------
; 选项页
; ---------------------------------------------------------------------------

!macro EServerKeepDataPage
  !define MUI_WELCOMEPAGE_TITLE "卸载本软件"
  !define MUI_WELCOMEPAGE_TEXT "卸载会删除软件程序文件。\r\n\r\n请勾选需要保留的数据（重装后可继续使用）："
  !insertmacro MUI_UNPAGE_WELCOME
  ; 必须在 MUI_UNPAGE_WELCOME 之后展开：
  ; 回调里用到的 $mui.WelcomePage 由 MUI2 在展开欢迎页时声明，
  ; 本文件比 MUI2.nsh 先被引入，提前声明会造成变量重复定义。
  !insertmacro EServerKeepDataCallbacks
!macroend

!macro EServerKeepDataCallbacks
  Function un.keepDataPageShow
    ; 卸载器里 MUI2 的欢迎页和完成页都会触发 SHOW 钩子，
    ; 只在第一个（欢迎页）追加控件
    ; keepDataState 初值为空字符串，非空表示已处理过
    ${If} $keepDataState != ""
      Return
    ${EndIf}
    StrCpy $keepDataState "1"

    ; MUI2 欢迎页正文标签区为 45u..175u（文字实际只占前两行），
    ; 按钮行约从 202u 开始，页面可视高约 193u，复选框必须落在 175u 之前
    ${NSD_CreateCheckBox} 120u 80u 195u 16u "保留网站与服务配置（Nginx、SSL 等）"
    Pop $keepDataConfigCtl
    ${NSD_Check} $keepDataConfigCtl

    ${NSD_CreateCheckBox} 120u 100u 195u 16u "保留数据库数据（MySQL 数据目录）"
    Pop $keepDataDatabaseCtl
    ${NSD_Check} $keepDataDatabaseCtl

    ${NSD_CreateCheckBox} 120u 120u 195u 16u "保留网站文件与软件设置（网站目录等）"
    Pop $keepDataWebsiteCtl
    ${NSD_Check} $keepDataWebsiteCtl
  FunctionEnd

  Function un.keepDataPageLeave
    ; 只在欢迎页离开时读取一次勾选状态
    ${If} $keepDataState != "1"
      Return
    ${EndIf}
    StrCpy $keepDataState "2"
    ${NSD_GetState} $keepDataConfigCtl $keepDataConfig
    ${NSD_GetState} $keepDataDatabaseCtl $keepDataDatabase
    ${NSD_GetState} $keepDataWebsiteCtl $keepDataWebsite
  FunctionEnd
!macroend

; ---------------------------------------------------------------------------
; 删除逻辑
; ---------------------------------------------------------------------------

!macro EServerRemoveFiles
  ${if} ${isUpdated}
    !insertmacro quitSuccess
  ${else}
    !insertmacro EServerRemoveFilesImpl
  ${endIf}
!macroend

; 删除逻辑以宏形式内联到 Section "un.install" 中执行
!macro EServerRemoveFilesImpl
  ; 静默卸载时没有选项页，读不到勾选状态。
  ; 此时按“全部保留”处理，避免误删用户数据。
  ${If} $keepDataConfig == ""
    StrCpy $keepDataConfig "1"
  ${EndIf}
  ${If} $keepDataDatabase == ""
    StrCpy $keepDataDatabase "1"
  ${EndIf}
  ${If} $keepDataWebsite == ""
    StrCpy $keepDataWebsite "1"
  ${EndIf}

  ${If} $keepDataConfig == "0"
  ${AndIf} $keepDataDatabase == "0"
  ${AndIf} $keepDataWebsite == "0"
    ; 三项全部不保留：与旧版行为一致，整个安装目录删除
    RMDir /r "$INSTDIR"
  ${Else}
    ; 至少保留一项：先移走 core\etc（防止符号链接被跟随误删），
    ; 删掉程序文件与未勾选保留的数据，最后把 core\etc 移回
    !insertmacro EServerKeepEtcMoveAway
    !insertmacro EServerRemoveProgramFiles
    !insertmacro EServerRemoveUnkeptData
    !insertmacro EServerKeepEtcMoveBack
  ${EndIf}
!macroend

; core\etc 下的内容被 core\childApp 中的符号链接指向，
; 而 NSIS 的 RMDir /r 会跟随目录联接把目标内容一并删除，
; 所以删除 core\childApp 之前必须先把 core\etc 整体移走。
!macro EServerKeepEtcMoveAway
  StrCpy $0 "$INSTDIR\${ESERVER_CORE_DIR}\${ESERVER_ETC_DIR}"
  IfFileExists "$0\*" 0 moveAwayDone
  ClearErrors
  Rename "$0" "$INSTDIR\${ESERVER_CORE_DIR}\${ESERVER_ETC_TMP}"
  ${If} ${Errors}
    ; 移走失败就退回“不删 etc”策略，宁可残留也不误删配置
    StrCpy $keepDataConfig "1"
  ${EndIf}
  moveAwayDone:
!macroend

!macro EServerKeepEtcMoveBack
  StrCpy $0 "$INSTDIR\${ESERVER_CORE_DIR}\${ESERVER_ETC_TMP}"
  IfFileExists "$0\*" 0 moveBackDone
  ClearErrors
  Rename "$0" "$INSTDIR\${ESERVER_CORE_DIR}\${ESERVER_ETC_DIR}"
  ${If} ${Errors}
    ; 移回失败则保留临时目录，不删除
  ${EndIf}
  moveBackDone:
!macroend

; 删除程序文件：$INSTDIR 顶层除 core 外的全部内容，以及 core 下的程序子目录
!macro EServerRemoveProgramFiles
  ; $INSTDIR 顶层：除 core 外全部删除
  ClearErrors
  FindFirst $findHandle $findName "$INSTDIR\*"
  ${If} ${Errors}
    Goto progDone
  ${EndIf}
  progLoop:
    StrCmp $findName "" progDone
    StrCmp $findName "." progNext
    StrCmp $findName ".." progNext
    ${If} $findName != "${ESERVER_CORE_DIR}"
      ; Delete 对目录失败、RMDir 对文件失败，两者都静默忽略，
      ; 这样空目录也能被清掉
      Delete "$INSTDIR\$findName"
      RMDir /r "$INSTDIR\$findName"
    ${EndIf}
    progNext:
    FindNext $findHandle $findName
    Goto progLoop
  progDone:
  FindClose $findHandle

  ; core 下：删掉除保留数据之外的全部内容
  !insertmacro EServerRemoveCoreNonData
!macroend

; 删除未被勾选保留的数据
!macro EServerRemoveUnkeptData
  ${If} $keepDataConfig != "1"
    RMDir /r "$INSTDIR\${ESERVER_CORE_DIR}\${ESERVER_ETC_DIR}"
    RMDir /r "$INSTDIR\${ESERVER_CORE_DIR}\${ESERVER_ETC_TMP}"
  ${EndIf}
  ${If} $keepDataDatabase != "1"
    RMDir /r "$INSTDIR\${ESERVER_CORE_DIR}\${ESERVER_DATABASE_DIR}"
  ${EndIf}
  ${If} $keepDataWebsite != "1"
    RMDir /r "$INSTDIR\${ESERVER_CORE_DIR}\${ESERVER_WWW_DIR}"
    RMDir /r "$INSTDIR\${ESERVER_CORE_DIR}\${ESERVER_CUSTOM_DIR}"
    Delete "$INSTDIR\${ESERVER_CORE_DIR}\${ESERVER_SETTINGS_FILE}"
  ${EndIf}
!macroend

; 删除 core 目录下除保留数据之外的全部内容
!macro EServerRemoveCoreNonData
  ClearErrors
  FindFirst $findHandle $findName "$INSTDIR\${ESERVER_CORE_DIR}\*"
  ${If} ${Errors}
    Goto coreDone
  ${EndIf}
  coreLoop:
    StrCmp $findName "" coreDone
    StrCmp $findName "." coreNext
    StrCmp $findName ".." coreNext
    ${If} $findName == "${ESERVER_ETC_DIR}"
    ${OrIf} $findName == "${ESERVER_ETC_TMP}"
    ${OrIf} $findName == "${ESERVER_DATABASE_DIR}"
    ${OrIf} $findName == "${ESERVER_WWW_DIR}"
    ${OrIf} $findName == "${ESERVER_CUSTOM_DIR}"
    ${OrIf} $findName == "${ESERVER_SETTINGS_FILE}"
      Goto coreNext
    ${EndIf}
    Delete "$INSTDIR\${ESERVER_CORE_DIR}\$findName"
    RMDir /r "$INSTDIR\${ESERVER_CORE_DIR}\$findName"
    coreNext:
    FindNext $findHandle $findName
    Goto coreLoop
  coreDone:
  FindClose $findHandle
!macroend

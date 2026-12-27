; Personalización del instalador NSIS de PymesAPP (electron-builder lo
; incluye vía "nsis.include" en package.json).
;
;  - Página de mantenimiento: si PymesAPP ya está instalado, ofrece
;    Reparar (o Actualizar, si la versión es otra) o Desinstalar.
;  - Página final: casilla "Crear acceso directo en el escritorio" además de
;    "Abrir PymesAPP ahora".
;
; Este archivo se guarda en UTF-8 con BOM para que NSIS lea bien las tildes.

!include nsDialogs.nsh
!include LogicLib.nsh

!ifndef BUILD_UNINSTALLER
  Var mantRaiz      ; "HKCU" o "HKLM" según dónde esté registrada la instalación
  Var mantVersion
  Var mantDir
  Var mantRadioReparar
  Var mantRadioDesinstalar

  !macro customWelcomePage
    Page custom MantenimientoMostrar MantenimientoSalir

    ; Busca una instalación previa (por usuario y luego para todo el equipo).
    ; Solo cuenta como instalada si el ejecutable existe de verdad: si quedó
    ; un registro huérfano (carpeta borrada a mano, desinstalación cortada)
    ; se limpia y se sigue como instalación nueva.
    Function MantenimientoDetectar
      StrCpy $mantRaiz ""
      ReadRegStr $mantDir HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
      ReadRegStr $mantVersion HKCU "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
      ${If} $mantDir != ""
        StrCpy $mantRaiz "HKCU"
      ${Else}
        ReadRegStr $mantDir HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation"
        ReadRegStr $mantVersion HKLM "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
        ${If} $mantDir != ""
          StrCpy $mantRaiz "HKLM"
        ${EndIf}
      ${EndIf}

      ${If} $mantRaiz != ""
      ${AndIfNot} ${FileExists} "$mantDir\${APP_EXECUTABLE_FILENAME}"
        ${If} $mantRaiz == "HKCU"
          DeleteRegKey HKCU "${UNINSTALL_REGISTRY_KEY}"
          DeleteRegKey HKCU "${INSTALL_REGISTRY_KEY}"
        ${Else}
          DeleteRegKey HKLM "${UNINSTALL_REGISTRY_KEY}"
          DeleteRegKey HKLM "${INSTALL_REGISTRY_KEY}"
        ${EndIf}
        RMDir "$mantDir" ; solo si quedó vacía
        StrCpy $mantRaiz ""
      ${EndIf}
    FunctionEnd

    Function MantenimientoMostrar
      Call MantenimientoDetectar
      ${If} $mantRaiz == ""
        Abort ; instalación nueva: se salta esta página
      ${EndIf}

      !insertmacro MUI_HEADER_TEXT "PymesAPP ya está instalado" "Versión $mantVersion · $mantDir"
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}

      ${NSD_CreateLabel} 0 0 100% 20u "Se encontró una instalación de PymesAPP en este equipo. ¿Qué quieres hacer?"
      Pop $0

      ${If} $mantVersion == "${VERSION}"
        StrCpy $1 "Reparar PymesAPP"
        StrCpy $2 "Vuelve a instalar los archivos de la aplicación y sus accesos directos. Tus datos (ventas, productos, gastos) se conservan."
      ${Else}
        StrCpy $1 "Actualizar a la versión ${VERSION}"
        StrCpy $2 "Reemplaza la versión $mantVersion por la ${VERSION}. Tus datos (ventas, productos, gastos) se conservan."
      ${EndIf}

      ${NSD_CreateRadioButton} 8u 28u 100% 12u "$1"
      Pop $mantRadioReparar
      ${NSD_CreateLabel} 22u 41u 90% 22u "$2"
      Pop $0

      ${NSD_CreateRadioButton} 8u 70u 100% 12u "Desinstalar PymesAPP"
      Pop $mantRadioDesinstalar
      ${NSD_CreateLabel} 22u 83u 90% 22u "Quita la aplicación, su carpeta y sus accesos directos de este equipo."
      Pop $0

      ${NSD_Check} $mantRadioReparar
      nsDialogs::Show
    FunctionEnd

    Function MantenimientoSalir
      ${NSD_GetState} $mantRadioDesinstalar $0
      ${If} $0 != ${BST_CHECKED}
        Return ; Reparar / Actualizar: sigue el flujo normal de instalación
      ${EndIf}

      ${If} $mantRaiz == "HKLM"
        StrCpy $1 "/allusers"
      ${Else}
        StrCpy $1 "/currentuser"
      ${EndIf}

      ; "_?=" hace que el desinstalador corra en su lugar y que ExecWait espere
      ; de verdad a que termine (sin eso NSIS se copia a %TEMP% y retorna
      ; al instante, y la carpeta quedaba a medio borrar).
      HideWindow
      ExecWait '"$mantDir\${UNINSTALL_FILENAME}" $1 _?=$mantDir' $0
      ${If} $0 == 0
        ; Corriendo en su lugar, el desinstalador no puede borrarse a sí
        ; mismo: se borra acá junto con la carpeta.
        Delete "$mantDir\${UNINSTALL_FILENAME}"
        RMDir "$mantDir" ; vacía tras el desinstalador; nunca recursivo sobre una ruta del registro
        MessageBox MB_OK|MB_ICONINFORMATION "PymesAPP se desinstaló de este equipo."
      ${EndIf}
      Quit
    FunctionEnd
  !macroend

  !macro customFinishPage
    Function AbrirPymesApp
      ${if} ${isUpdated}
        StrCpy $1 "--updated"
      ${else}
        StrCpy $1 ""
      ${endif}
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
    FunctionEnd

    Function CrearAccesoEscritorio
      CreateShortCut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0
    FunctionEnd

    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_TEXT "Abrir PymesAPP ahora"
    !define MUI_FINISHPAGE_RUN_FUNCTION "AbrirPymesApp"
    !define MUI_FINISHPAGE_SHOWREADME
    !define MUI_FINISHPAGE_SHOWREADME_TEXT "Crear acceso directo en el escritorio"
    !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "CrearAccesoEscritorio"
    !insertmacro MUI_PAGE_FINISH
  !macroend
!endif

; El acceso directo del escritorio lo crea la casilla de arriba (no
; electron-builder), así que también hay que quitarlo al desinstalar. Y la
; carpeta de instalación se borra si quedó vacía (desinstalación desde
; Configuración > Aplicaciones, que no pasa por el instalador).
!macro customUnInstall
  Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  RMDir "$INSTDIR"
!macroend

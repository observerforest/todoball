#define UNICODE
#define _UNICODE
#include <windows.h>
#include <commctrl.h>
#include <stdbool.h>

// Windows broadcasts its query before Tao handles WM_ENDSESSION by exiting.
// Delegate the result to the normal window procedure; never veto shutdown.
static void (*sessionEnding)(void);
static LRESULT CALLBACK sessionMessage(HWND window, UINT message, WPARAM wp, LPARAM lp,
                                      UINT_PTR id, DWORD_PTR data) {
    (void)data;
    if (message == WM_QUERYENDSESSION) sessionEnding();
    if (message == WM_NCDESTROY) RemoveWindowSubclass(window, sessionMessage, id);
    return DefSubclassProc(window, message, wp, lp);
}

bool tb_quit_install(HWND window, void (*ending)(void)) {
    sessionEnding = ending;
    return SetWindowSubclass(window, sessionMessage, (UINT_PTR)sessionMessage, 0) != FALSE;
}

int tb_quit_discard(bool english) {
    const TASKDIALOG_BUTTON buttons[] = {
        { 100, english ? L"Try Again" : L"再试一次" },
        { 101, english ? L"Quit Anyway" : L"仍然退出" }
    };
    TASKDIALOGCONFIG dialog = {0};
    dialog.cbSize = sizeof(dialog);
    dialog.pszWindowTitle = L"TodoBall";
    dialog.pszMainIcon = TD_WARNING_ICON;
    dialog.pszMainInstruction = english ? L"Some edits haven’t been saved" : L"还有编辑没有保存";
    dialog.pszContent = english ? L"If you quit now, your last unsaved edits will be lost."
                                : L"如果仍然退出，最后未保存的编辑会丢失。";
    dialog.pButtons = buttons;
    dialog.cButtons = ARRAYSIZE(buttons);
    dialog.nDefaultButton = buttons[0].nButtonID;
    int selected = 0;
    if (SUCCEEDED(TaskDialogIndirect(&dialog, &selected, NULL, NULL)))
        return selected == buttons[1].nButtonID;
    // Common Controls v6 is in Tauri's application manifest. If it cannot
    // display this dialog, still require an explicit choice before discarding.
    int fallback = MessageBoxW(NULL, english
        ? L"Some edits haven’t been saved. Quit anyway? Yes discards the last unsaved edits. No tries saving again."
        : L"还有编辑没有保存。仍然退出？选择“是”会丢失最后未保存的编辑，选择“否”再试一次。",
        L"TodoBall", MB_ICONWARNING | MB_YESNO | MB_DEFBUTTON2 | MB_SETFOREGROUND);
    return fallback == IDYES ? 1 : fallback == IDNO ? 0 : -1;
}

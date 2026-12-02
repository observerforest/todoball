#import <AppKit/AppKit.h>
#import <CoreServices/CoreServices.h>
#import <objc/runtime.h>
#include <stdbool.h>

static void (*requestQuit)(void);
static void (*beginSystem)(void);
static void (*releaseSystem)(void);
static bool awaitingSystem;
static __weak NSWindow *quitDialogWindow;
static uint32_t maximumWaitMs;
static uint64_t systemRequest;

static void finishSystem(void) {
    if (!awaitingSystem) return;
    awaitingSystem = false;
    releaseSystem(); // If logout is cancelled, later user quits need fresh acknowledgements.
    [NSApp replyToApplicationShouldTerminate:YES];
}

void tb_quit_allow_system(void) {
    // Defer the reply until AppKit has received NSTerminateLater from the delegate.
    dispatch_async(dispatch_get_main_queue(), ^{ finishSystem(); });
}

// Muda's built-in Quit (Cmd+Q) calls NSApp's terminate: directly. Tao implements
// applicationWillTerminate:, which runs too late to defer that request.
static NSApplicationTerminateReply shouldTerminate(id delegate, SEL selector, NSApplication *app) {
    (void)delegate; (void)selector; (void)app;
    NSAppleEventDescriptor *event = NSAppleEventManager.sharedAppleEventManager.currentAppleEvent;
    OSType reason = [event paramDescriptorForKeyword:kAEQuitReason].enumCodeValue;
    if (reason == kAEShutDown || reason == kAERestart || reason == kAEReallyLogOut || reason == kAELogOut) {
        if (!awaitingSystem) {
            awaitingSystem = true;
            uint64_t current = ++systemRequest;
            beginSystem();
            if (quitDialogWindow && NSApp.modalWindow == quitDialogWindow) [NSApp abortModal];
            // Independent of any blocked or absent WebView. No interactive prompt during logout.
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)maximumWaitMs * NSEC_PER_MSEC),
                           dispatch_get_main_queue(), ^{ if (systemRequest == current) finishSystem(); });
        }
        return NSTerminateLater;
    }
    requestQuit();
    return NSTerminateCancel; // The coordinator exits through Tauri after all acknowledgements.
}

// If a future host delegate already implements the optional method, preserve its
// implementation and still route the application's menu and keyboard quit.
@interface TBQuitMenu : NSObject
+ (void)request:(id)sender;
@end
@implementation TBQuitMenu
+ (void)request:(id)sender { (void)sender; requestQuit(); }
@end

static void protectMenu(NSMenu *menu) {
    for (NSMenuItem *item in menu.itemArray) {
        if (item.action == @selector(terminate:)) { item.target = TBQuitMenu.class; item.action = @selector(request:); }
        if (item.submenu) protectMenu(item.submenu);
    }
}

bool tb_quit_install(void (*request)(void), void (*ending)(void), void (*system)(void), void (*release)(void), uint32_t timeoutMs) {
    id<NSApplicationDelegate> delegate = NSApp.delegate;
    SEL selector = @selector(applicationShouldTerminate:);
    requestQuit = request;
    beginSystem = system;
    releaseSystem = release;
    maximumWaitMs = timeoutMs;
    [NSWorkspace.sharedWorkspace.notificationCenter addObserverForName:NSWorkspaceWillPowerOffNotification
        object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) { (void)note; ending(); }];
    struct objc_method_description method = protocol_getMethodDescription(
        @protocol(NSApplicationDelegate), selector, NO, YES);
    if (!delegate || [delegate respondsToSelector:selector] || !method.types ||
        !class_addMethod(object_getClass(delegate), selector, (IMP)shouldTerminate, method.types)) {
        protectMenu(NSApp.mainMenu);
        [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown handler:^NSEvent *(NSEvent *event) {
            NSEventModifierFlags modifiers = event.modifierFlags & (NSEventModifierFlagCommand |
                NSEventModifierFlagOption | NSEventModifierFlagControl | NSEventModifierFlagShift);
            if (modifiers == NSEventModifierFlagCommand && [event.charactersIgnoringModifiers.lowercaseString isEqual:@"q"]) {
                request(); return nil;
            }
            return event;
        }];
        return false;
    }
    // AppKit caches which optional delegate callbacks the installed delegate implements.
    NSApp.delegate = nil;
    NSApp.delegate = delegate;
    return true;
}

bool tb_quit_discard(bool english) {
    NSAlert *alert = [NSAlert new];
    alert.alertStyle = NSAlertStyleWarning;
    alert.messageText = english ? @"Some edits haven’t been saved" : @"还有编辑没有保存";
    alert.informativeText = english ? @"If you quit now, your last unsaved edits will be lost."
                                    : @"如果仍然退出，最后未保存的编辑会丢失。";
    [alert addButtonWithTitle:english ? @"Try Again" : @"再试一次"];
    [alert addButtonWithTitle:english ? @"Quit Anyway" : @"仍然退出"];
    [NSApp activateIgnoringOtherApps:YES];
    quitDialogWindow = alert.window;
    bool discard = [alert runModal] == NSAlertSecondButtonReturn;
    quitDialogWindow = nil;
    return discard;
}

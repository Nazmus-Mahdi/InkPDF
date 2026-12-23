// Tests only (INK_PDF_OFFSCREEN): the app runs as usual, but its windows stay outside every screen,
// off the taskbar, and never take the focus, so a test run doesn't get in the way of other work. Sound is off too.
import { app, Menu, Notification, type BrowserWindow } from 'electron';

const FAR = -20000;

export function keepOffscreen() {
  // Windows would stop drawing a window nobody can see, and Chromium would slow its timers down.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('mute-audio');
  // A Windows menu would open on the screen: tests read it here instead.
  Menu.prototype.popup = function () { (globalThis as any).lastMenu = this; };
  Notification.prototype.show = function () { this.emit('close'); };
  app.on('browser-window-created', (_e, w) => hide(w));
}

function hide(w: BrowserWindow) {
  let full = false;
  w.setSkipTaskbar(true);
  // Windows gives the focus to the next window when one closes: never to a test's window.
  w.setFocusable(false);
  const away = () => w.setPosition(FAR, FAR);
  const focused = () => { w.emit('focus'); };
  Object.assign(w, {
    show() {
      away();
      w.showInactive();
      away();
      focused();
    },
    focus: focused,
    maximize() {},
    minimize() {},
    restore() {},
    // Real full screen would cover a screen: only say that it happened.
    isFullScreen: () => full,
    setFullScreen(on: boolean) {
      if (on === full) return;
      full = on;
      setImmediate(() => { if (!w.isDestroyed()) w.emit(on ? 'enter-full-screen' : 'leave-full-screen'); });
    },
  });
}

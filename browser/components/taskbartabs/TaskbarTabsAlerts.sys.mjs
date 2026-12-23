/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const kObserverTopic = "alerts-resolve-desktop-entry";
const kEnabledPref = "browser.taskbarTabs.enabled";

let lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  TaskbarTabs: "moz-src:///browser/components/taskbartabs/TaskbarTabs.sys.mjs",
});

let gInitialized = false;

/**
 * Lightweight observer that attributes Linux libnotify web notifications to
 * the matching pinned Taskbar Tab desktop entry without eagerly loading
 * TaskbarTabsRegistry when the feature is disabled.
 */
export const TaskbarTabsAlerts = {
  init() {
    if (gInitialized) {
      return;
    }
    gInitialized = true;
    Services.obs.addObserver(this, kObserverTopic);
    if (Services.prefs.getBoolPref(kEnabledPref, false)) {
      lazy.TaskbarTabs.waitUntilReady().catch(() => {});
    }
  },

  uninit() {
    if (!gInitialized) {
      return;
    }
    gInitialized = false;
    Services.obs.removeObserver(this, kObserverTopic);
  },

  observe(aSubject, aTopic) {
    if (aTopic !== kObserverTopic) {
      return;
    }
    if (!Services.prefs.getBoolPref(kEnabledPref, false)) {
      return;
    }
    if (!(aSubject instanceof Ci.nsIAlertNotification)) {
      return;
    }
    if (aSubject.desktopEntry) {
      return;
    }
    const desktopEntry = lazy.TaskbarTabs.resolveDesktopEntryForAlert(aSubject);
    if (desktopEntry) {
      aSubject.desktopEntry = desktopEntry;
    }
  },
};

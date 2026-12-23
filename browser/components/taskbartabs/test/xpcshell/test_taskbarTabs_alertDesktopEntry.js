/* Any copyright is dedicated to the Public Domain.
http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  ShellService: "moz-src:///browser/components/shell/ShellService.sys.mjs",
  sinon: "resource://testing-common/Sinon.sys.mjs",
  TaskbarTabs: "moz-src:///browser/components/taskbartabs/TaskbarTabs.sys.mjs",
  TaskbarTabsAlerts:
    "moz-src:///browser/components/taskbartabs/TaskbarTabsAlerts.sys.mjs",
  TaskbarTabsUtils:
    "moz-src:///browser/components/taskbartabs/TaskbarTabsUtils.sys.mjs",
});

function makeAlert({
  url = "https://keep.google.com/",
  userContextId = 0,
  inPrivateBrowsing = false,
  systemPrincipal = false,
  desktopEntry = "",
} = {}) {
  const ssm = Services.scriptSecurityManager;
  const principal = systemPrincipal
    ? ssm.getSystemPrincipal()
    : ssm.createContentPrincipal(Services.io.newURI(url), {
        userContextId,
      });

  const alert = Cc["@mozilla.org/alert-notification;1"].createInstance(
    Ci.nsIAlertNotification
  );
  alert.init(
    "test-alert",
    "",
    "Title",
    "Body",
    false,
    "",
    "auto",
    "en",
    "",
    principal,
    inPrivateBrowsing,
    false,
    false,
    []
  );
  if (desktopEntry) {
    alert.desktopEntry = desktopEntry;
  }
  return alert;
}

add_setup(async function () {
  do_get_profile();
  Services.prefs.setBoolPref("browser.taskbarTabs.enabled", true);
  await TaskbarTabs.waitUntilReady();
  registerCleanupFunction(() => {
    sinon.restore();
    TaskbarTabsAlerts.uninit();
    Services.prefs.clearUserPref("browser.taskbarTabs.enabled");
  });
});

add_task(function test_getLinuxDesktopEntryForTab() {
  Assert.equal(
    TaskbarTabsUtils.getLinuxDesktopEntryForTab(null),
    null,
    "Null tab returns null"
  );
  Assert.equal(
    TaskbarTabsUtils.getLinuxDesktopEntryForTab({ shortcutRelativePath: null }),
    null,
    "Unpinned tab returns null"
  );
  Assert.equal(
    TaskbarTabsUtils.getLinuxDesktopEntryForTab({
      shortcutRelativePath: "firefox.webapp-1234.desktop",
    }),
    "firefox.webapp-1234",
    "Strips .desktop suffix"
  );
  Assert.equal(
    TaskbarTabsUtils.getLinuxDesktopEntryForTab({
      shortcutRelativePath: "applications/firefox.webapp-abcd.desktop",
    }),
    "firefox.webapp-abcd",
    "Strips directory prefix and .desktop suffix"
  );
  Assert.equal(
    TaskbarTabsUtils.getLinuxDesktopEntryForTab({
      shortcutRelativePath: ".desktop",
    }),
    null,
    "Empty stem returns null"
  );
});

add_task(async function test_resolveDesktopEntryForAlert_matrix() {
  const sandbox = sinon.createSandbox();
  let createdAppId = null;
  let resolvePin;
  const pinCalled = new Promise(resolve => {
    resolvePin = resolve;
  });

  sandbox
    .stub(ShellService, "createLinuxDesktopEntry")
    .callsFake(async appId => {
      createdAppId = appId;
      resolvePin();
    });
  sandbox.stub(ShellService, "deleteLinuxDesktopEntry").resolves();

  const url = Services.io
    .newURI("https://keep.google.com/")
    .QueryInterface(Ci.nsIURL);

  // Create without waiting for pin first: assert unpinned guard returns null.
  const { taskbarTab, pin } = await TaskbarTabs.findOrCreateTaskbarTab(url, 0);

  const unpinnedAlert = makeAlert({
    url: "https://keep.google.com/",
    userContextId: 0,
  });
  Assert.equal(
    TaskbarTabs.resolveDesktopEntryForAlert(unpinnedAlert),
    null,
    "Unpinned Taskbar Tab does not override desktop-entry"
  );

  // Wait for pinning to complete so shortcutRelativePath is persisted.
  await pin;
  await pinCalled;
  Assert.ok(createdAppId, "createLinuxDesktopEntry was called");

  const expectedDesktopEntry = TaskbarTabsUtils._determineNewDesktopEntryName(
    taskbarTab.id
  );
  Assert.equal(
    createdAppId,
    expectedDesktopEntry,
    "Desktop entry name matches Taskbar Tab ID"
  );

  // Positive match via direct resolver.
  const pinnedAlert = makeAlert({
    url: "https://keep.google.com/notes",
    userContextId: 0,
  });
  Assert.equal(
    TaskbarTabs.resolveDesktopEntryForAlert(pinnedAlert),
    expectedDesktopEntry,
    "Pinned Taskbar Tab resolves its desktop-entry"
  );

  // Positive match via observer topic.
  TaskbarTabsAlerts.init();
  const observedAlert = makeAlert({
    url: "https://keep.google.com/notes",
    userContextId: 0,
  });
  Services.obs.notifyObservers(observedAlert, "alerts-resolve-desktop-entry");
  Assert.equal(
    observedAlert.desktopEntry,
    expectedDesktopEntry,
    "Observer sets desktopEntry on matching alert"
  );

  // Negative guards.
  const otherContainerAlert = makeAlert({
    url: "https://keep.google.com/",
    userContextId: 2,
  });
  Assert.equal(
    TaskbarTabs.resolveDesktopEntryForAlert(otherContainerAlert),
    null,
    "Mismatched container returns null"
  );

  const privateAlert = makeAlert({
    url: "https://keep.google.com/",
    inPrivateBrowsing: true,
  });
  Assert.equal(
    TaskbarTabs.resolveDesktopEntryForAlert(privateAlert),
    null,
    "Private browsing alert returns null"
  );

  const systemAlert = makeAlert({ systemPrincipal: true });
  Assert.equal(
    TaskbarTabs.resolveDesktopEntryForAlert(systemAlert),
    null,
    "System principal alert returns null"
  );

  // Observer respects pre-populated desktopEntry.
  const presetAlert = makeAlert({
    url: "https://keep.google.com/",
    desktopEntry: "custom.app",
  });
  Services.obs.notifyObservers(presetAlert, "alerts-resolve-desktop-entry");
  Assert.equal(
    presetAlert.desktopEntry,
    "custom.app",
    "Observer preserves pre-populated desktopEntry"
  );

  // Pref disabled returns null.
  Services.prefs.setBoolPref("browser.taskbarTabs.enabled", false);
  Assert.equal(
    TaskbarTabs.resolveDesktopEntryForAlert(pinnedAlert),
    null,
    "Returns null when feature pref is disabled"
  );
  Services.prefs.setBoolPref("browser.taskbarTabs.enabled", true);

  TaskbarTabsAlerts.uninit();
  await TaskbarTabs.removeTaskbarTab(taskbarTab.id);
  sandbox.restore();
});
add_task(function test_alertNotification_initWithObject_copies_desktopEntry() {
  const original = makeAlert({
    url: "https://keep.google.com/",
    desktopEntry: "firefox.webapp-copy-test",
  });
  const copy = Cc["@mozilla.org/alert-notification;1"].createInstance(
    Ci.nsIAlertNotification
  );
  copy.initWithObject(original);
  Assert.equal(
    copy.desktopEntry,
    "firefox.webapp-copy-test",
    "initWithObject copies desktopEntry"
  );
});

add_task(function test_taskbarTabsAlerts_lifecycle_and_guards() {
  // Calling init() twice should be idempotent.
  TaskbarTabsAlerts.init();
  TaskbarTabsAlerts.init();

  // Non-alert subjects and unrelated topics must not throw.
  Services.obs.notifyObservers(null, "alerts-resolve-desktop-entry");
  TaskbarTabsAlerts.observe({}, "alerts-resolve-desktop-entry");
  TaskbarTabsAlerts.observe(makeAlert(), "unrelated-topic");

  // After uninit(), observer no longer mutates notifications.
  TaskbarTabsAlerts.uninit();
  TaskbarTabsAlerts.uninit();

  const alert = makeAlert({ url: "https://keep.google.com/" });
  Services.obs.notifyObservers(alert, "alerts-resolve-desktop-entry");
  Assert.equal(
    alert.desktopEntry,
    "",
    "Unregistered observer does not modify desktopEntry"
  );
});

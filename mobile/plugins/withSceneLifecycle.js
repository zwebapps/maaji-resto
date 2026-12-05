/**
 * Adopts the UIScene life cycle on iOS.
 *
 * Why: an app built with the iOS 27 SDK and run on iOS 27 is killed by UIKit
 * at launch unless it declares a scene manifest — "Application failed to
 * launch: UIScene life cycle is required for apps built with this SDK."
 * App Review rejected Maaji 1.0.0 (2) for exactly that (2026-12-05,
 * guideline 2.1, "crashed on launch"): build 1 used the iOS 26 SDK and
 * launched fine, build 2 was the first one archived with Xcode 27.2.
 *
 * The Expo 57 prebuild template still creates the window in
 * `AppDelegate.didFinishLaunching` and writes no scene manifest, but Expo
 * ships the scene delegate itself (`ExpoAppSceneDelegate`, ObjC name
 * `EXExpoAppSceneDelegate`). This plugin wires the template up to it:
 *
 * 1. Info.plist gets `UIApplicationSceneManifest` naming
 *    `EXExpoAppSceneDelegate` (one window scene, no multi-window).
 * 2. `AppDelegate` conforms to `ExpoReactNativeFactoryProvider` and stops
 *    creating its own window — the scene delegate creates it from the
 *    connecting `UIWindowScene`, starts React Native into it, and re-feeds
 *    URL / user-activity / life-cycle events to the app delegate, so the
 *    Linking overrides and every Expo subscriber keep working.
 *
 * `ios/` is generated and git-ignored, so this has to live here to survive
 * every `expo prebuild` and every EAS build. It throws when the template no
 * longer looks the way it expects rather than shipping a half-migrated
 * delegate; once the Expo template adopts scenes itself, the edits are
 * skipped (both steps are idempotent) and this plugin can be deleted.
 */
const { withAppDelegate, withInfoPlist } = require("expo/config-plugins");

const SCENE_DELEGATE_CLASS = "EXExpoAppSceneDelegate";
const PROVIDER = "ExpoReactNativeFactoryProvider";

function withSceneManifest(config) {
  return withInfoPlist(config, (cfg) => {
    if (!cfg.modResults.UIApplicationSceneManifest) {
      cfg.modResults.UIApplicationSceneManifest = {
        UIApplicationSupportsMultipleScenes: false,
        UISceneConfigurations: {
          UIWindowSceneSessionRoleApplication: [
            {
              UISceneConfigurationName: "Default Configuration",
              UISceneDelegateClassName: SCENE_DELEGATE_CLASS,
            },
          ],
        },
      };
    }
    return cfg;
  });
}

/** The template's own window + startReactNative block, which the scene
 *  delegate replaces. Matched loosely on whitespace. */
const WINDOW_BLOCK =
  /\n#if os\(iOS\) \|\| os\(tvOS\)\s*\n\s*window = UIWindow\(frame: UIScreen\.main\.bounds\)\s*\n\s*factory\.startReactNative\([\s\S]*?launchOptions: launchOptions\)\s*\n#endif\n/;

function patchAppDelegate(src) {
  if (src.includes(PROVIDER)) return src; // already scene-based

  const classDecl = "class AppDelegate: ExpoAppDelegate {";
  if (!src.includes(classDecl) || !WINDOW_BLOCK.test(src)) {
    throw new Error(
      "withSceneLifecycle: AppDelegate.swift does not match the Expo template this plugin " +
        "patches. Adopt the UIScene life cycle by hand (see ExpoAppSceneDelegate in " +
        "node_modules/expo/ios/AppDelegates) — without it the app dies at launch on iOS 27.",
    );
  }

  return src
    .replace(classDecl, `class AppDelegate: ExpoAppDelegate, ${PROVIDER} {`)
    .replace(
      WINDOW_BLOCK,
      "\n    // The window is created and React Native started by EXExpoAppSceneDelegate\n" +
        "    // (UIScene life cycle — required by iOS 27, see plugins/withSceneLifecycle.js).\n",
    );
}

function withSceneLifecycle(config) {
  config = withSceneManifest(config);
  return withAppDelegate(config, (cfg) => {
    if (cfg.modResults.language !== "swift") {
      throw new Error("withSceneLifecycle: expected a Swift AppDelegate.");
    }
    cfg.modResults.contents = patchAppDelegate(cfg.modResults.contents);
    return cfg;
  });
}

module.exports = withSceneLifecycle;
module.exports.patchAppDelegate = patchAppDelegate;

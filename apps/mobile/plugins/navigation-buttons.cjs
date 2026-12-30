/**
 * The back, home and recents buttons follow the phone's theme while the app is open.
 *
 * React Native colours them once, when the app starts. The activity is not made again when Android goes from dark to
 * light (`uiMode` is in its `configChanges`), so the buttons stayed white, on a page that had turned white (seen on an
 * Android 11 emulator, 2026-12-30). This colours them again on that change. Below Android 10 the system has no dark
 * theme to change to, and React Native paints the bar itself. Up to Android 11 it uses the older flags, as React Native
 * does for the status bar: there the newer call takes the status bar over too, and React Native's flag is then ignored.
 */

const { withMainActivity } = require('expo/config-plugins');

const MARK = '// Written by apps/mobile/plugins/navigation-buttons.cjs.';

const OVERRIDE = `
  ${MARK}
  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
    super.onConfigurationChanged(newConfig)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    val night = newConfig.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK
    val dark = night == android.content.res.Configuration.UI_MODE_NIGHT_YES
    if (Build.VERSION.SDK_INT > Build.VERSION_CODES.R) {
      androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightNavigationBars = !dark
      return
    }
    @Suppress("DEPRECATION")
    val light = android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
    @Suppress("DEPRECATION")
    window.decorView.systemUiVisibility = window.decorView.systemUiVisibility.let { if (dark) it and light.inv() else it or light }
  }
`;

/** The generated MainActivity with the override before its closing brace, once. */
function addNavigationButtons(contents) {
  if (contents.includes(MARK)) return contents;
  const end = contents.lastIndexOf('}');
  if (end < 0 || !contents.includes('class MainActivity') || !contents.includes('import android.os.Build')) {
    throw new Error('navigation-buttons: the generated MainActivity is not the one this knows');
  }
  if (contents.includes('onConfigurationChanged')) {
    throw new Error('navigation-buttons: MainActivity handles onConfigurationChanged already');
  }
  return `${contents.slice(0, end)}${OVERRIDE}${contents.slice(end)}`;
}

function withNavigationButtons(config) {
  return withMainActivity(config, (modConfig) => {
    modConfig.modResults.contents = addNavigationButtons(modConfig.modResults.contents);
    return modConfig;
  });
}

module.exports = withNavigationButtons;
module.exports.addNavigationButtons = addNavigationButtons;

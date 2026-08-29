/// The three-face type system, ported from the web app's `layout.tsx` split:
///   - **display**  Bricolage Grotesque — page titles, big figures
///   - **sans/body** Inter — everything that reads as prose or UI
///   - **mono**     IBM Plex Mono with tabular figures — measured values, labels
///
/// Fonts are pulled at runtime by `google_fonts` (cached on device) rather than
/// bundled as binary assets, which this environment can't write.
library;

import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

class LifeText {
  const LifeText._();

  /// Bricolage Grotesque — the display face for headings and hero numbers.
  static TextStyle display([TextStyle? base]) =>
      GoogleFonts.bricolageGrotesque(textStyle: base);

  /// Inter — the body/UI face.
  static TextStyle sans([TextStyle? base]) => GoogleFonts.inter(textStyle: base);

  /// IBM Plex Mono with tabular figures, so numbers don't jitter as they update
  /// (the web app's `.tnum` / `font-variant-numeric: tabular-nums`).
  static TextStyle mono([TextStyle? base]) => GoogleFonts.ibmPlexMono(
        textStyle: base,
        fontFeatures: const [FontFeature.tabularFigures()],
      );
}

/// A Material [TextTheme] with Inter as the base and Bricolage on the large
/// display/headline roles, tinted for the given foreground colour.
TextTheme appTextTheme(Color foreground) {
  final base = GoogleFonts.interTextTheme().apply(
    bodyColor: foreground,
    displayColor: foreground,
  );

  TextStyle? disp(TextStyle? s) => s == null ? null : LifeText.display(s);

  return base.copyWith(
    displayLarge: disp(base.displayLarge),
    displayMedium: disp(base.displayMedium),
    displaySmall: disp(base.displaySmall),
    headlineLarge: disp(base.headlineLarge),
    headlineMedium: disp(base.headlineMedium),
    headlineSmall: disp(base.headlineSmall),
    titleLarge: disp(base.titleLarge),
  );
}

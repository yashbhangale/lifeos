/// Colour tokens, ported 1:1 from `src/app/globals.css`.
///
/// The web app declares every colour in **oklch**, which Flutter's `Color` can't
/// express. Rather than pre-baking ~50 hex values by hand (and hiding the
/// relationship to the source), we convert oklch → sRGB at runtime with [oklch]
/// and declare each token with the exact same L/C/H numbers the CSS uses.
library;

import 'dart:math' as math;
import 'package:flutter/material.dart';

/// `context.lifeColors` — the ported token set for the current theme.
extension LifeColorsContext on BuildContext {
  LifeColors get lifeColors =>
      Theme.of(this).extension<LifeColors>() ?? LifeColors.light;
}

/// Converts an oklch colour to an sRGB [Color].
///
/// `l` 0–1 lightness, `c` chroma, `h` hue degrees, `opacity` 0–1. Out-of-gamut
/// results are clamped per channel (matching how a browser renders these).
Color oklch(double l, double c, double h, [double opacity = 1.0]) {
  final hRad = h * math.pi / 180.0;
  final a = c * math.cos(hRad);
  final b = c * math.sin(hRad);

  // oklab → LMS (cubed) → linear sRGB.
  final lp = l + 0.3963377774 * a + 0.2158037573 * b;
  final mp = l - 0.1055613458 * a - 0.0638541728 * b;
  final sp = l - 0.0894841775 * a - 1.2914855480 * b;

  final lc = lp * lp * lp;
  final mc = mp * mp * mp;
  final sc = sp * sp * sp;

  final rLin = 4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc;
  final gLin = -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc;
  final bLin = -0.0041960863 * lc - 0.7034186147 * mc + 1.7076147010 * sc;

  int enc(double v) {
    // Gamma-encode. Negatives take the linear branch and clamp to 0 (no NaN
    // from pow of a negative), out-of-range highs clamp to 1.
    final s = v <= 0.0031308 ? 12.92 * v : 1.055 * math.pow(v, 1 / 2.4) - 0.055;
    return (s.clamp(0.0, 1.0) * 255.0).round();
  }

  return Color.fromARGB(
    (opacity.clamp(0.0, 1.0) * 255).round(),
    enc(rLin),
    enc(gLin),
    enc(bLin),
  );
}

/// The full token set for one brightness. Exposed to widgets as a
/// [ThemeExtension] so `Theme.of(context).extension<LifeColors>()` reaches the
/// area hues and rail colours that Material's [ColorScheme] has no slot for.
@immutable
class LifeColors extends ThemeExtension<LifeColors> {
  const LifeColors({
    required this.background,
    required this.foreground,
    required this.card,
    required this.cardForeground,
    required this.primary,
    required this.primaryForeground,
    required this.secondary,
    required this.secondaryForeground,
    required this.muted,
    required this.mutedForeground,
    required this.accent,
    required this.accentForeground,
    required this.destructive,
    required this.destructiveForeground,
    required this.border,
    required this.input,
    required this.ring,
    required this.success,
    required this.warning,
    required this.areaCalendar,
    required this.areaTasks,
    required this.areaGoals,
    required this.areaHealth,
    required this.areaJournal,
    required this.areaNotes,
    required this.railNight,
    required this.railDay,
    required this.railLine,
  });

  final Color background;
  final Color foreground;
  final Color card;
  final Color cardForeground;
  final Color primary;
  final Color primaryForeground;
  final Color secondary;
  final Color secondaryForeground;
  final Color muted;
  final Color mutedForeground;
  final Color accent;
  final Color accentForeground;
  final Color destructive;
  final Color destructiveForeground;
  final Color border;
  final Color input;
  final Color ring;
  final Color success;
  final Color warning;
  final Color areaCalendar;
  final Color areaTasks;
  final Color areaGoals;
  final Color areaHealth;
  final Color areaJournal;
  final Color areaNotes;
  final Color railNight;
  final Color railDay;
  final Color railLine;

  /// The identity hue for a life area, by the same keys the web app used.
  Color area(String key) {
    switch (key) {
      case 'calendar':
        return areaCalendar;
      case 'tasks':
        return areaTasks;
      case 'goals':
        return areaGoals;
      case 'health':
        return areaHealth;
      case 'journal':
        return areaJournal;
      case 'notes':
        return areaNotes;
      default:
        return primary;
    }
  }

  static final LifeColors light = LifeColors(
    background: oklch(1, 0, 0),
    foreground: oklch(0.145, 0, 0),
    card: oklch(1, 0, 0),
    cardForeground: oklch(0.145, 0, 0),
    primary: oklch(0.205, 0, 0),
    primaryForeground: oklch(0.985, 0, 0),
    secondary: oklch(0.97, 0, 0),
    secondaryForeground: oklch(0.205, 0, 0),
    muted: oklch(0.97, 0, 0),
    mutedForeground: oklch(0.556, 0, 0),
    accent: oklch(0.97, 0, 0),
    accentForeground: oklch(0.205, 0, 0),
    destructive: oklch(0.577, 0.245, 27.325),
    destructiveForeground: oklch(0.985, 0, 0),
    border: oklch(0.922, 0, 0),
    input: oklch(0.922, 0, 0),
    ring: oklch(0.708, 0, 0),
    success: oklch(0.62, 0.16, 149),
    warning: oklch(0.72, 0.16, 70),
    areaCalendar: oklch(0.58, 0.14, 258),
    areaTasks: oklch(0.60, 0.13, 172),
    areaGoals: oklch(0.62, 0.15, 300),
    areaHealth: oklch(0.63, 0.15, 24),
    areaJournal: oklch(0.62, 0.12, 96),
    areaNotes: oklch(0.64, 0.13, 62),
    railNight: oklch(0.94, 0.012, 258),
    railDay: oklch(0.985, 0.008, 96),
    railLine: oklch(0.86, 0, 0),
  );

  static final LifeColors dark = LifeColors(
    background: oklch(0.145, 0, 0),
    foreground: oklch(0.985, 0, 0),
    card: oklch(0.185, 0, 0),
    cardForeground: oklch(0.985, 0, 0),
    primary: oklch(0.985, 0, 0),
    primaryForeground: oklch(0.205, 0, 0),
    secondary: oklch(0.269, 0, 0),
    secondaryForeground: oklch(0.985, 0, 0),
    muted: oklch(0.269, 0, 0),
    mutedForeground: oklch(0.708, 0, 0),
    accent: oklch(0.269, 0, 0),
    accentForeground: oklch(0.985, 0, 0),
    destructive: oklch(0.704, 0.191, 22.216),
    destructiveForeground: oklch(0.985, 0, 0),
    border: oklch(1, 0, 0, 0.12),
    input: oklch(1, 0, 0, 0.15),
    ring: oklch(0.556, 0, 0),
    success: oklch(0.7, 0.15, 149),
    warning: oklch(0.79, 0.15, 70),
    areaCalendar: oklch(0.72, 0.12, 258),
    areaTasks: oklch(0.74, 0.11, 172),
    areaGoals: oklch(0.75, 0.13, 300),
    areaHealth: oklch(0.72, 0.13, 24),
    areaJournal: oklch(0.78, 0.11, 96),
    areaNotes: oklch(0.77, 0.11, 62),
    railNight: oklch(0.24, 0.014, 258),
    railDay: oklch(0.34, 0.012, 96),
    railLine: oklch(1, 0, 0, 0.18),
  );

  @override
  LifeColors copyWith({
    Color? background,
    Color? foreground,
    Color? card,
    Color? cardForeground,
    Color? primary,
    Color? primaryForeground,
    Color? secondary,
    Color? secondaryForeground,
    Color? muted,
    Color? mutedForeground,
    Color? accent,
    Color? accentForeground,
    Color? destructive,
    Color? destructiveForeground,
    Color? border,
    Color? input,
    Color? ring,
    Color? success,
    Color? warning,
    Color? areaCalendar,
    Color? areaTasks,
    Color? areaGoals,
    Color? areaHealth,
    Color? areaJournal,
    Color? areaNotes,
    Color? railNight,
    Color? railDay,
    Color? railLine,
  }) {
    return LifeColors(
      background: background ?? this.background,
      foreground: foreground ?? this.foreground,
      card: card ?? this.card,
      cardForeground: cardForeground ?? this.cardForeground,
      primary: primary ?? this.primary,
      primaryForeground: primaryForeground ?? this.primaryForeground,
      secondary: secondary ?? this.secondary,
      secondaryForeground: secondaryForeground ?? this.secondaryForeground,
      muted: muted ?? this.muted,
      mutedForeground: mutedForeground ?? this.mutedForeground,
      accent: accent ?? this.accent,
      accentForeground: accentForeground ?? this.accentForeground,
      destructive: destructive ?? this.destructive,
      destructiveForeground: destructiveForeground ?? this.destructiveForeground,
      border: border ?? this.border,
      input: input ?? this.input,
      ring: ring ?? this.ring,
      success: success ?? this.success,
      warning: warning ?? this.warning,
      areaCalendar: areaCalendar ?? this.areaCalendar,
      areaTasks: areaTasks ?? this.areaTasks,
      areaGoals: areaGoals ?? this.areaGoals,
      areaHealth: areaHealth ?? this.areaHealth,
      areaJournal: areaJournal ?? this.areaJournal,
      areaNotes: areaNotes ?? this.areaNotes,
      railNight: railNight ?? this.railNight,
      railDay: railDay ?? this.railDay,
      railLine: railLine ?? this.railLine,
    );
  }

  @override
  LifeColors lerp(ThemeExtension<LifeColors>? other, double t) {
    if (other is! LifeColors) return this;
    Color mix(Color a, Color b) => Color.lerp(a, b, t)!;
    return LifeColors(
      background: mix(background, other.background),
      foreground: mix(foreground, other.foreground),
      card: mix(card, other.card),
      cardForeground: mix(cardForeground, other.cardForeground),
      primary: mix(primary, other.primary),
      primaryForeground: mix(primaryForeground, other.primaryForeground),
      secondary: mix(secondary, other.secondary),
      secondaryForeground: mix(secondaryForeground, other.secondaryForeground),
      muted: mix(muted, other.muted),
      mutedForeground: mix(mutedForeground, other.mutedForeground),
      accent: mix(accent, other.accent),
      accentForeground: mix(accentForeground, other.accentForeground),
      destructive: mix(destructive, other.destructive),
      destructiveForeground: mix(destructiveForeground, other.destructiveForeground),
      border: mix(border, other.border),
      input: mix(input, other.input),
      ring: mix(ring, other.ring),
      success: mix(success, other.success),
      warning: mix(warning, other.warning),
      areaCalendar: mix(areaCalendar, other.areaCalendar),
      areaTasks: mix(areaTasks, other.areaTasks),
      areaGoals: mix(areaGoals, other.areaGoals),
      areaHealth: mix(areaHealth, other.areaHealth),
      areaJournal: mix(areaJournal, other.areaJournal),
      areaNotes: mix(areaNotes, other.areaNotes),
      railNight: mix(railNight, other.railNight),
      railDay: mix(railDay, other.railDay),
      railLine: mix(railLine, other.railLine),
    );
  }
}

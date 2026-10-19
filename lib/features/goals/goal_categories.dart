/// The fixed set of goal categories offered in the form. Free-text categories
/// from older data still render; these are just the quick-pick options. Mirrors
/// the category chips in the web app's goal form.
library;

const List<String> kGoalCategories = [
  'career',
  'learning',
  'health',
  'personal',
  'finance',
];

/// Title-cases a category slug for display (`learning` → `Learning`).
String capitalize(String value) {
  if (value.isEmpty) return value;
  return value[0].toUpperCase() + value.substring(1);
}

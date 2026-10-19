/// Static configuration: OAuth endpoints and scopes, Google REST base URLs, and
/// the default `Settings` values that mirror the Prisma schema defaults.
///
/// The one value you must supply is the Android OAuth **client id** (see
/// `README.md`). It's read from a `--dart-define`, so it never lives in source:
///   flutter run --dart-define=GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com
library;

// ─── OAuth (Google, public/native client + PKCE, no secret) ───────────────────

/// Populated at build time. Empty until you pass `--dart-define=GOOGLE_CLIENT_ID=…`.
const String kGoogleClientId =
    String.fromEnvironment('GOOGLE_CLIENT_ID', defaultValue: '');

/// Reverse-DNS custom scheme registered in `AndroidManifest.xml`
/// (`manifestPlaceholders[appAuthRedirectScheme]`). Must equal the app id.
const String kOAuthRedirectScheme = 'com.lifeos.lifeos';
const String kOAuthRedirectUri = '$kOAuthRedirectScheme:/oauth2redirect';

const String kOAuthAuthorizationEndpoint =
    'https://accounts.google.com/o/oauth2/v2/auth';
const String kOAuthTokenEndpoint = 'https://oauth2.googleapis.com/token';
const String kOAuthRevokeEndpoint = 'https://oauth2.googleapis.com/revoke';

/// Reduced scope set. All `fitness.*` / `googlehealth.*` scopes from the web app
/// are dropped — health comes from Health Connect on device instead.
const List<String> kGoogleScopes = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/drive.file',
];

// ─── Google REST base URLs ────────────────────────────────────────────────────

const String kCalendarApiBase = 'https://www.googleapis.com/calendar/v3';
const String kTasksApiBase = 'https://tasks.googleapis.com/tasks/v1';
const String kDocsApiBase = 'https://docs.googleapis.com/v1';
const String kDriveApiBase = 'https://www.googleapis.com/drive/v3';
const String kDriveUploadBase = 'https://www.googleapis.com/upload/drive/v3';
const String kPeopleApiBase = 'https://people.googleapis.com/v1';

// ─── Settings defaults (mirror prisma/schema.prisma) ──────────────────────────

const String kDefaultTimezone = 'Asia/Kolkata';
const String kDefaultTheme = 'system'; // system | light | dark
const String kDefaultHealthSheetRange = 'Sheet1!A:E';
const String kDefaultCalendarIds = 'primary';

/// The Drive folder created on first sign-in to hold one Doc per note.
const String kNotesFolderName = 'Personal OS — Notes';

/// Refresh access tokens this many seconds before they actually expire.
const int kTokenRefreshSkewSeconds = 60;

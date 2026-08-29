import 'package:go_router/go_router.dart';

import '../features/auth/session.dart';
import '../features/auth/sign_in_screen.dart';
import '../features/calendar/calendar_screen.dart';
import '../features/chat/chat_screen.dart';
import '../features/dashboard/home_screen.dart';
import '../features/goals/goals_screen.dart';
import '../features/health/health_screen.dart';
import '../features/journal/journal_screen.dart';
import '../features/notes/notes_screen.dart';
import '../features/settings/settings_screen.dart';
import '../features/tasks/tasks_screen.dart';
import 'shell.dart';

/// The app router. Eight persistent branches inside a [StatefulShellRoute]; a
/// top-level `/signin` route sits outside the shell.
///
/// [session] is the `refreshListenable`, so signing in or out re-runs [redirect]
/// and moves the app between the sign-in screen and the shell automatically.
/// Calendar is a sub-route of the Home branch, so opening it keeps the Home tab
/// highlighted (matching the web app's information architecture).
GoRouter buildRouter(SessionController session) {
  return GoRouter(
    initialLocation: '/home',
    refreshListenable: session,
    redirect: (context, state) {
      final signedIn = session.isSignedIn;
      final atSignIn = state.matchedLocation == '/signin';
      if (!signedIn) return atSignIn ? null : '/signin';
      if (atSignIn) return '/home';
      return null;
    },
    routes: [
      GoRoute(path: '/signin', builder: (_, __) => const SignInScreen()),
      StatefulShellRoute.indexedStack(
        builder: (_, __, navigationShell) => AppShell(navigationShell: navigationShell),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/home',
                builder: (_, __) => const HomeScreen(),
                routes: [
                  GoRoute(path: 'calendar', builder: (_, __) => const CalendarScreen()),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [GoRoute(path: '/tasks', builder: (_, __) => const TasksScreen())],
          ),
          StatefulShellBranch(
            routes: [GoRoute(path: '/goals', builder: (_, __) => const GoalsScreen())],
          ),
          StatefulShellBranch(
            routes: [GoRoute(path: '/journal', builder: (_, __) => const JournalScreen())],
          ),
          StatefulShellBranch(
            routes: [GoRoute(path: '/notes', builder: (_, __) => const NotesScreen())],
          ),
          StatefulShellBranch(
            routes: [GoRoute(path: '/health', builder: (_, __) => const HealthScreen())],
          ),
          StatefulShellBranch(
            routes: [GoRoute(path: '/ai', builder: (_, __) => const ChatScreen())],
          ),
          StatefulShellBranch(
            routes: [GoRoute(path: '/settings', builder: (_, __) => const SettingsScreen())],
          ),
        ],
      ),
    ],
  );
}

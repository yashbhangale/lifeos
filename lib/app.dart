import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import 'core/theme/theme.dart';
import 'data/services.dart';
import 'features/auth/session.dart';
import 'navigation/router.dart';

/// Root widget. Publishes the [Services] container and the [SessionController]
/// down the tree via `Provider`, then renders the routed [MaterialApp].
class LifeOsApp extends StatelessWidget {
  const LifeOsApp({super.key, required this.services, required this.session});

  final Services services;
  final SessionController session;

  @override
  Widget build(BuildContext context) {
    return MultiProvider(
      providers: [
        Provider<Services>.value(value: services),
        ChangeNotifierProvider<SessionController>.value(value: session),
      ],
      child: const _Root(),
    );
  }
}

class _Root extends StatefulWidget {
  const _Root();

  @override
  State<_Root> createState() => _RootState();
}

class _RootState extends State<_Root> {
  late final GoRouter _router;

  @override
  void initState() {
    super.initState();
    // Built once; the router listens to the session for auth-driven redirects.
    _router = buildRouter(context.read<SessionController>());
  }

  @override
  Widget build(BuildContext context) {
    // Watch drives theme rebuilds when the user flips light/dark in Settings (P2).
    final themeMode = context.watch<SessionController>().themeMode;
    return MaterialApp.router(
      title: 'Personal OS',
      debugShowCheckedModeBanner: false,
      theme: buildTheme(Brightness.light),
      darkTheme: buildTheme(Brightness.dark),
      themeMode: themeMode,
      routerConfig: _router,
    );
  }
}

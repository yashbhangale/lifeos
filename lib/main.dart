import 'package:flutter/material.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:timezone/data/latest_all.dart' as tzdata;

import 'app.dart';
import 'data/services.dart';
import 'features/auth/session.dart';

/// App entry point. Order matters:
///   1. bind the framework,
///   2. load the IANA timezone database (`date.dart` is useless without it),
///   3. load `en_GB` date symbols so `intl` formatters don't throw,
///   4. open SQLite + build the DI container,
///   5. hydrate the session from the DB,
///   6. run.
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  tzdata.initializeTimeZones();
  await initializeDateFormatting('en_GB', null);

  final services = await Services.boot();
  final session = SessionController(services);
  await session.load();

  runApp(LifeOsApp(services: services, session: session));
}

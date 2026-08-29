/// Screen state for the Health tab. Loads today's summary and the 30-day window
/// in parallel, and forwards manual logs to the repository, reloading on success.
library;

import 'package:flutter/foundation.dart';

import '../../data/services.dart';
import '../auth/session.dart';
import 'health_aggregate.dart';
import 'health_repository.dart';

class HealthProvider extends ChangeNotifier {
  HealthProvider(Services services, this._session) : _repo = HealthRepository(services);

  final HealthRepository _repo;
  final SessionController _session;

  bool _loading = true;
  String? _error;
  List<HealthSummary> _today = const [];
  HealthWindow? _window;

  bool get loading => _loading;
  String? get error => _error;
  List<HealthSummary> get today => _today;
  HealthWindow? get window => _window;

  Future<void> load() async {
    final user = _session.user;
    if (user == null) return;

    _loading = true;
    _error = null;
    notifyListeners();

    try {
      final tz = _session.timezone;
      // Start both before awaiting so they run concurrently.
      final todayFuture = _repo.todaySummary(user.id, tz);
      final windowFuture = _repo.metricWindow(user.id, tz, days: 30);
      _today = await todayFuture;
      _window = await windowFuture;
    } catch (e) {
      _error = '$e';
    } finally {
      _loading = false;
      notifyListeners();
    }
  }

  Future<HealthLogResult> submitLog(String dateISO, Map<String, String> fields) async {
    final user = _session.user;
    if (user == null) return const HealthLogResult.failure('Not signed in.');

    final result = await _repo.logManual(
      userId: user.id,
      tz: _session.timezone,
      dateISO: dateISO,
      fields: fields,
    );
    if (result.ok) await load();
    return result;
  }
}

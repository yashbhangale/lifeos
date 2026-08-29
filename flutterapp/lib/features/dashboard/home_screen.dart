import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../common/placeholder.dart';

/// Dashboard tab (branch 0). The real editorial dashboard — day rail, stat strip,
/// area panels — arrives in P6. Calendar lives as a sub-route of this branch so
/// the Home tab stays highlighted while it's open.
class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return FeaturePlaceholder(
      title: 'Personal OS',
      icon: Icons.dashboard_outlined,
      note: 'Dashboard — coming in P6',
      actions: [
        IconButton(
          tooltip: 'Calendar',
          icon: const Icon(Icons.calendar_month_outlined),
          onPressed: () => context.push('/home/calendar'),
        ),
      ],
    );
  }
}

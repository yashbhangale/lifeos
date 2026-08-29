import 'package:flutter/material.dart';

import '../common/placeholder.dart';

/// AI assistant tab. The agentic chat (providers, tool loop, streaming, slash
/// commands) is built in P5.
class ChatScreen extends StatelessWidget {
  const ChatScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const FeaturePlaceholder(
      title: 'Assistant',
      icon: Icons.auto_awesome,
      note: 'Agentic AI — coming in P5',
    );
  }
}

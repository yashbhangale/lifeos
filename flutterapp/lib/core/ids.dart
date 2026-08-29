/// ID generation. The web app used Prisma's `cuid()`; on device we use UUID v4,
/// which is just as collision-safe for a single-user local database.
library;

import 'package:uuid/uuid.dart';

const _uuid = Uuid();

/// A fresh random id for a new row (replaces Prisma's `@default(cuid())`).
String newId() => _uuid.v4();

/// Per-integration result wrapper, so one broken Google connection degrades a
/// single card instead of blanking the whole dashboard.
///
/// PORT of the `Source<T>` union in `src/lib/dashboard.ts`. Three states:
///   - [SourceOk]           the data loaded
///   - [SourceError]        it failed; `needsReconnect` distinguishes an expired
///                          grant (re-auth) from a transient error (retry)
///   - [SourceNotConfigured] the feature was never set up (e.g. no journal doc)
library;

sealed class Source<T> {
  const Source();

  bool get isOk => this is SourceOk<T>;

  /// The data if this is [SourceOk], otherwise null.
  T? get dataOrNull => switch (this) {
        SourceOk<T>(:final data) => data,
        _ => null,
      };
}

class SourceOk<T> extends Source<T> {
  const SourceOk(this.data);
  final T data;
}

class SourceError<T> extends Source<T> {
  const SourceError(this.error, {this.needsReconnect = false});
  final String error;
  final bool needsReconnect;
}

class SourceNotConfigured<T> extends Source<T> {
  const SourceNotConfigured();
}

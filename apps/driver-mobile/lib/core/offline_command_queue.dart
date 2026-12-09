import 'dart:math';

enum OfflineCommandStatus { pending, synced, failed }

class OfflineDriverCommand {
  OfflineDriverCommand({
    required this.clientEventId,
    required this.commandType,
    required this.deviceRecordedAt,
    required this.payload,
    this.status = OfflineCommandStatus.pending,
    this.attemptCount = 0,
    this.lastError,
  });

  final String clientEventId;
  final String commandType;
  final DateTime deviceRecordedAt;
  final Map<String, dynamic> payload;
  OfflineCommandStatus status;
  int attemptCount;
  String? lastError;

  Map<String, dynamic> toSyncJson() {
    return <String, dynamic>{
      'clientEventId': clientEventId,
      'commandType': commandType,
      'deviceRecordedAt': deviceRecordedAt.toUtc().toIso8601String(),
      'payload': payload,
    };
  }
}

/// Fila offline-first com geração determinística de `clientEventId` (UUIDv4)
/// e `deviceRecordedAt` UTC para sincronização idempotente via `/mobile-sync/commands`.
class DriverOfflineQueue {
  final List<OfflineDriverCommand> _commands = <OfflineDriverCommand>[];
  final Random _random = Random.secure();

  List<OfflineDriverCommand> get all => List<OfflineDriverCommand>.unmodifiable(_commands);

  List<OfflineDriverCommand> get pending => _commands
      .where((OfflineDriverCommand cmd) => cmd.status != OfflineCommandStatus.synced)
      .toList(growable: false);

  String _generateUuidV4() {
    String hex(int count) {
      final StringBuffer buffer = StringBuffer();
      for (int i = 0; i < count; i++) {
        buffer.write(_random.nextInt(16).toRadixString(16));
      }
      return buffer.toString();
    }

    final int variant = 8 + _random.nextInt(4);
    return '${hex(8)}-${hex(4)}-4${hex(3)}-${variant.toRadixString(16)}${hex(3)}-${hex(12)}';
  }

  OfflineDriverCommand enqueue({
    required String commandType,
    required Map<String, dynamic> payload,
  }) {
    final OfflineDriverCommand command = OfflineDriverCommand(
      clientEventId: _generateUuidV4(),
      commandType: commandType,
      deviceRecordedAt: DateTime.now().toUtc(),
      payload: Map<String, dynamic>.from(payload),
    );
    _commands.insert(0, command);
    return command;
  }

  void markSynced(String clientEventId) {
    for (final OfflineDriverCommand cmd in _commands) {
      if (cmd.clientEventId == clientEventId) {
        cmd.status = OfflineCommandStatus.synced;
        cmd.lastError = null;
      }
    }
  }

  void markFailed(String clientEventId, String errorMessage) {
    for (final OfflineDriverCommand cmd in _commands) {
      if (cmd.clientEventId == clientEventId) {
        cmd.status = OfflineCommandStatus.failed;
        cmd.attemptCount += 1;
        cmd.lastError = errorMessage;
      }
    }
  }
}

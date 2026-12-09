import 'dart:math';

enum PassengerCommandStatus { pending, synced, failed }

class OfflinePassengerCommand {
  OfflinePassengerCommand({
    required this.clientEventId,
    required this.commandType,
    required this.deviceRecordedAt,
    required this.payload,
    this.status = PassengerCommandStatus.pending,
    this.lastError,
  });

  final String clientEventId;
  final String commandType;
  final DateTime deviceRecordedAt;
  final Map<String, dynamic> payload;
  PassengerCommandStatus status;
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

class PassengerOfflineQueue {
  final List<OfflinePassengerCommand> _items = <OfflinePassengerCommand>[];
  final Random _random = Random.secure();

  List<OfflinePassengerCommand> get all => List<OfflinePassengerCommand>.unmodifiable(_items);

  List<OfflinePassengerCommand> get pending => _items
      .where((OfflinePassengerCommand c) => c.status != PassengerCommandStatus.synced)
      .toList(growable: false);

  String _generateUuidV4() {
    String hex(int count) {
      final StringBuffer sb = StringBuffer();
      for (int i = 0; i < count; i++) {
        sb.write(_random.nextInt(16).toRadixString(16));
      }
      return sb.toString();
    }

    final int variant = 8 + _random.nextInt(4);
    return '${hex(8)}-${hex(4)}-4${hex(3)}-${variant.toRadixString(16)}${hex(3)}-${hex(12)}';
  }

  OfflinePassengerCommand enqueue({
    required String commandType,
    required Map<String, dynamic> payload,
  }) {
    final OfflinePassengerCommand cmd = OfflinePassengerCommand(
      clientEventId: _generateUuidV4(),
      commandType: commandType,
      deviceRecordedAt: DateTime.now().toUtc(),
      payload: Map<String, dynamic>.from(payload),
    );
    _items.insert(0, cmd);
    return cmd;
  }

  void markSynced(String clientEventId) {
    for (final OfflinePassengerCommand item in _items) {
      if (item.clientEventId == clientEventId) {
        item.status = PassengerCommandStatus.synced;
        item.lastError = null;
      }
    }
  }

  void markFailed(String clientEventId, String error) {
    for (final OfflinePassengerCommand item in _items) {
      if (item.clientEventId == clientEventId) {
        item.status = PassengerCommandStatus.failed;
        item.lastError = error;
      }
    }
  }
}

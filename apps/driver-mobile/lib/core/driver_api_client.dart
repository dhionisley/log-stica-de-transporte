import 'dart:convert';
import 'dart:io';

import 'driver_session.dart';
import 'offline_command_queue.dart';

class SyncBatchSummary {
  const SyncBatchSummary({
    required this.syncedCount,
    required this.failedCount,
    required this.message,
  });

  final int syncedCount;
  final int failedCount;
  final String message;
}

class DriverApiClient {
  DriverApiClient({HttpClient? httpClient})
      : _httpClient = httpClient ?? HttpClient() {
    _httpClient.connectionTimeout = const Duration(seconds: 8);
  }

  final HttpClient _httpClient;

  Future<Map<String, dynamic>> _postJson({
    required DriverSession session,
    required String path,
    required Map<String, dynamic> body,
  }) async {
    final String base = session.apiBaseUrl.replaceAll(RegExp(r'/+$'), '');
    final Uri uri = Uri.parse('$base$path');
    final HttpClientRequest request = await _httpClient.postUrl(uri);
    request.headers.set(HttpHeaders.contentTypeHeader, 'application/json; charset=utf-8');
    request.headers.set('x-tenant-id', session.tenantId);
    request.headers.set('x-actor-id', session.driverId);
    request.headers.set(
      'x-request-id',
      'drv-${DateTime.now().microsecondsSinceEpoch}',
    );
    if (session.accessToken != null && session.accessToken!.isNotEmpty) {
      request.headers.set(HttpHeaders.authorizationHeader, 'Bearer ${session.accessToken}');
    }

    request.add(utf8.encode(jsonEncode(body)));
    final HttpClientResponse response = await request.close();
    final String rawBody = await response.transform(utf8.decoder).join();

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw HttpException(
        'HTTP ${response.statusCode}: ${rawBody.isEmpty ? 'erro na API' : rawBody}',
        uri: uri,
      );
    }

    if (rawBody.trim().isEmpty) {
      return <String, dynamic>{};
    }

    final dynamic decoded = jsonDecode(rawBody);
    if (decoded is Map<String, dynamic>) {
      return decoded;
    }
    return <String, dynamic>{'data': decoded};
  }

  Future<SyncBatchSummary> syncPendingQueue({
    required DriverSession session,
    required DriverOfflineQueue queue,
  }) async {
    final List<OfflineDriverCommand> pendingCommands = queue.pending;
    if (pendingCommands.isEmpty) {
      return const SyncBatchSummary(
        syncedCount: 0,
        failedCount: 0,
        message: 'Nenhum comando pendente para sincronizar.',
      );
    }

    int synced = 0;
    int failed = 0;

    try {
      await _postJson(
        session: session,
        path: '/mobile-sync/commands',
        body: <String, dynamic>{
          'deviceId': 'driver-device-${session.driverId}',
          'commands': pendingCommands.map((OfflineDriverCommand c) => c.toSyncJson()).toList(),
        },
      );

      for (final OfflineDriverCommand cmd in pendingCommands) {
        queue.markSynced(cmd.clientEventId);
        synced += 1;
      }

      return SyncBatchSummary(
        syncedCount: synced,
        failedCount: 0,
        message: '$synced comando(s) sincronizado(s) com idempotência.',
      );
    } catch (err) {
      for (final OfflineDriverCommand cmd in pendingCommands) {
        queue.markFailed(cmd.clientEventId, err.toString());
        failed += 1;
      }
      return SyncBatchSummary(
        syncedCount: 0,
        failedCount: failed,
        message: 'Sem conexão com a API; $failed comando(s) preservados na fila offline.',
      );
    }
  }

  Future<bool> dispatchSosDirect({
    required DriverSession session,
    required OfflineDriverCommand sosCommand,
  }) async {
    try {
      await _postJson(
        session: session,
        path: '/emergencies/sos',
        body: <String, dynamic>{
          'clientEventId': sosCommand.clientEventId,
          'initiatorType': 'DRIVER',
          'initiatorId': session.driverId,
          'latitude': sosCommand.payload['latitude'] ?? -23.55052,
          'longitude': sosCommand.payload['longitude'] ?? -46.633308,
          'notes': sosCommand.payload['notes'] ?? 'SOS acionado pelo app do motorista',
        },
      );
      return true;
    } catch (_) {
      return false;
    }
  }
}

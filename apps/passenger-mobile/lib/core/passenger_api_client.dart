import 'dart:convert';
import 'dart:io';

import 'passenger_offline_queue.dart';
import 'passenger_session.dart';

class AssignedVehicleSnapshot {
  const AssignedVehicleSnapshot({
    required this.plate,
    required this.status,
    required this.etaMinutes,
    this.latitude,
    this.longitude,
  });

  final String plate;
  final String status;
  final int etaMinutes;
  final double? latitude;
  final double? longitude;
}

class PassengerApiClient {
  PassengerApiClient({HttpClient? httpClient})
      : _httpClient = httpClient ?? HttpClient() {
    _httpClient.connectionTimeout = const Duration(seconds: 8);
  }

  final HttpClient _httpClient;

  void _applyHeaders(HttpClientRequest req, PassengerSession session) {
    req.headers.set(HttpHeaders.contentTypeHeader, 'application/json; charset=utf-8');
    req.headers.set('x-tenant-id', session.tenantId);
    req.headers.set('x-actor-id', session.passengerId);
    req.headers.set('x-request-id', 'pax-${DateTime.now().microsecondsSinceEpoch}');
    if (session.accessToken != null && session.accessToken!.isNotEmpty) {
      req.headers.set(HttpHeaders.authorizationHeader, 'Bearer ${session.accessToken}');
    }
  }

  Future<AssignedVehicleSnapshot?> fetchCurrentVehicle(PassengerSession session) async {
    try {
      final String base = session.apiBaseUrl.replaceAll(RegExp(r'/+$'), '');
      final Uri uri = Uri.parse(
        '$base/tracking/passenger/current-vehicle?employeeId=${Uri.encodeQueryComponent(session.passengerId)}',
      );
      final HttpClientRequest req = await _httpClient.getUrl(uri);
      _applyHeaders(req, session);
      final HttpClientResponse res = await req.close();
      if (res.statusCode < 200 || res.statusCode >= 300) {
        return null;
      }
      final String body = await res.transform(utf8.decoder).join();
      final dynamic decoded = jsonDecode(body);
      if (decoded is! Map<String, dynamic>) return null;

      return AssignedVehicleSnapshot(
        plate: (decoded['vehiclePlate'] ?? decoded['plate'] ?? 'VEIC-ATIVO').toString(),
        status: (decoded['tripStatus'] ?? decoded['status'] ?? 'EN_ROUTE').toString(),
        etaMinutes: (decoded['etaMinutes'] is num) ? (decoded['etaMinutes'] as num).toInt() : 6,
        latitude: (decoded['latitude'] is num) ? (decoded['latitude'] as num).toDouble() : null,
        longitude: (decoded['longitude'] is num) ? (decoded['longitude'] as num).toDouble() : null,
      );
    } catch (_) {
      return null;
    }
  }

  Future<String> syncPendingCommands({
    required PassengerSession session,
    required PassengerOfflineQueue queue,
  }) async {
    final List<OfflinePassengerCommand> pending = queue.pending;
    if (pending.isEmpty) {
      return 'Nenhum evento pendente.';
    }
    try {
      final String base = session.apiBaseUrl.replaceAll(RegExp(r'/+$'), '');
      final Uri uri = Uri.parse('$base/mobile-sync/commands');
      final HttpClientRequest req = await _httpClient.postUrl(uri);
      _applyHeaders(req, session);
      req.add(
        utf8.encode(
          jsonEncode(<String, dynamic>{
            'deviceId': 'passenger-device-${session.passengerId}',
            'commands': pending.map((OfflinePassengerCommand c) => c.toSyncJson()).toList(),
          }),
        ),
      );
      final HttpClientResponse res = await req.close();
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw HttpException('HTTP ${res.statusCode}');
      }
      for (final OfflinePassengerCommand cmd in pending) {
        queue.markSynced(cmd.clientEventId);
      }
      return '${pending.length} evento(s) sincronizado(s).';
    } catch (err) {
      for (final OfflinePassengerCommand cmd in pending) {
        queue.markFailed(cmd.clientEventId, err.toString());
      }
      return 'Sem conexão agora; eventos preservados na fila offline.';
    }
  }

  Future<bool> triggerPassengerSos({
    required PassengerSession session,
    required OfflinePassengerCommand sosCommand,
  }) async {
    try {
      final String base = session.apiBaseUrl.replaceAll(RegExp(r'/+$'), '');
      final Uri uri = Uri.parse('$base/emergencies/sos');
      final HttpClientRequest req = await _httpClient.postUrl(uri);
      _applyHeaders(req, session);
      req.add(
        utf8.encode(
          jsonEncode(<String, dynamic>{
            'clientEventId': sosCommand.clientEventId,
            'initiatorType': 'PASSENGER',
            'initiatorId': session.passengerId,
            'latitude': sosCommand.payload['latitude'] ?? -23.561414,
            'longitude': sosCommand.payload['longitude'] ?? -46.655881,
            'notes': 'SOS acionado pelo passageiro — alerta imediato ao motorista e CCO',
          }),
        ),
      );
      final HttpClientResponse res = await req.close();
      return res.statusCode >= 200 && res.statusCode < 300;
    } catch (_) {
      return false;
    }
  }
}

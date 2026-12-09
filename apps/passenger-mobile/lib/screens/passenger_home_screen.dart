import 'package:flutter/material.dart';

import '../core/passenger_api_client.dart';
import '../core/passenger_offline_queue.dart';
import '../core/passenger_session.dart';

class PassengerHomeScreen extends StatefulWidget {
  const PassengerHomeScreen({super.key});

  @override
  State<PassengerHomeScreen> createState() => _PassengerHomeScreenState();
}

class _PassengerHomeScreenState extends State<PassengerHomeScreen> {
  final PassengerOfflineQueue _queue = PassengerOfflineQueue();
  final PassengerApiClient _apiClient = PassengerApiClient();
  final PassengerSession _session = PassengerSession.defaultPilot;

  late final DateTime _cancellationDeadline =
      DateTime.now().add(const Duration(minutes: 30));

  int _selectedTab = 0;
  String _boardingState = 'EXPECTED';
  bool _syncing = false;
  AssignedVehicleSnapshot? _vehicle;

  @override
  void initState() {
    super.initState();
    _refreshVehicleLocation();
  }

  void _showSnack(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _refreshVehicleLocation() async {
    final AssignedVehicleSnapshot? snapshot =
        await _apiClient.fetchCurrentVehicle(_session);
    if (!mounted) return;
    setState(() => _vehicle = snapshot);
  }

  void _confirmBoarding() {
    setState(() => _boardingState = 'BOARDED');
    _queue.enqueue(
      commandType: 'BOARDING_PASSENGER_CONFIRMED',
      payload: <String, dynamic>{
        'passengerId': _session.passengerId,
        'status': 'BOARDED',
      },
    );
    _showSnack('Embarque confirmado por você e salvo para sincronização.');
  }

  void _confirmDropoff() {
    setState(() => _boardingState = 'DROPPED_OFF');
    _queue.enqueue(
      commandType: 'DROPOFF_PASSENGER_CONFIRMED',
      payload: <String, dynamic>{
        'passengerId': _session.passengerId,
        'status': 'DROPPED_OFF',
      },
    );
    _showSnack('Desembarque confirmado e salvo offline.');
  }

  void _cancelOwnRide() {
    final bool allowed = DateTime.now().isBefore(_cancellationDeadline);
    if (!allowed) {
      _showSnack('Janela de cancelamento encerrada (regra dos 30 minutos).');
      return;
    }
    setState(() => _boardingState = 'CANCELLED');
    _queue.enqueue(
      commandType: 'PASSENGER_SELF_CANCELLED',
      payload: <String, dynamic>{
        'passengerId': _session.passengerId,
        'reason': 'Cancelamento solicitado dentro da janela de 30 minutos',
      },
    );
    _showSnack('Cancelamento registrado dentro da janela regulamentar.');
  }

  Future<void> _triggerSos() async {
    final OfflinePassengerCommand cmd = _queue.enqueue(
      commandType: 'PASSENGER_SOS_TRIGGERED',
      payload: <String, dynamic>{
        'priority': 'CRITICAL',
        'latitude': -23.561414,
        'longitude': -46.655881,
      },
    );
    setState(() {});

    final bool delivered = await _apiClient.triggerPassengerSos(
      session: _session,
      sosCommand: cmd,
    );
    if (delivered) {
      _queue.markSynced(cmd.clientEventId);
      setState(() {});
      _showSnack('SOS enviado! Motorista e Central de Operações notificados.');
    } else {
      _showSnack('Sem sinal agora: SOS salvo com prioridade crítica para envio imediato.');
    }
  }

  Future<void> _syncEvents() async {
    if (_syncing) return;
    setState(() => _syncing = true);
    final String msg = await _apiClient.syncPendingCommands(
      session: _session,
      queue: _queue,
    );
    if (!mounted) return;
    setState(() => _syncing = false);
    _showSnack(msg);
  }

  Widget _buildMyTripTab() {
    final int remainingMinutes = _cancellationDeadline
        .difference(DateTime.now())
        .inMinutes
        .clamp(0, 30);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        Text(
          'Olá, ${_session.employeeName}',
          style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 4),
        const Text(
          'Privacidade LGPD ativa: você visualiza apenas os dados da sua própria viagem.',
          style: TextStyle(color: Colors.black54, fontSize: 13),
        ),
        const SizedBox(height: 16),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: <Widget>[
                    const Text(
                      'Seu Veículo Atribuído',
                      style: TextStyle(fontWeight: FontWeight.w600, fontSize: 16),
                    ),
                    Chip(label: Text(_boardingState)),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  _vehicle != null
                      ? 'Placa ${_vehicle!.plate} • Status: ${_vehicle!.status} • ETA ${_vehicle!.etaMinutes} min'
                      : 'Aguardando telemetria ao vivo do veículo atribuído (/tracking/passenger/current-vehicle)',
                  style: const TextStyle(fontSize: 13),
                ),
                const SizedBox(height: 12),
                Text(
                  'Cancelamento próprio disponível por mais $remainingMinutes min.',
                  style: const TextStyle(fontSize: 12, color: Colors.black54),
                ),
                const SizedBox(height: 16),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: <Widget>[
                    FilledButton.icon(
                      onPressed: _boardingState == 'EXPECTED' ? _confirmBoarding : null,
                      icon: const Icon(Icons.check_circle_outline),
                      label: const Text('Confirmar Embarque'),
                    ),
                    FilledButton.tonalIcon(
                      onPressed: _boardingState == 'BOARDED' ? _confirmDropoff : null,
                      icon: const Icon(Icons.flag_outlined),
                      label: const Text('Confirmar Desembarque'),
                    ),
                    OutlinedButton(
                      onPressed: _boardingState == 'EXPECTED' && remainingMinutes > 0
                          ? _cancelOwnRide
                          : null,
                      child: const Text('Cancelar Viagem'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        OutlinedButton.icon(
          onPressed: _refreshVehicleLocation,
          icon: const Icon(Icons.my_location),
          label: const Text('Atualizar Posição do Veículo'),
        ),
      ],
    );
  }

  Widget _buildSyncTab() {
    final List<OfflinePassengerCommand> items = _queue.all;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: <Widget>[
            Text(
              'Meus Eventos (${_queue.pending.length} pendentes)',
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
            ),
            FilledButton.icon(
              onPressed: _syncing ? null : _syncEvents,
              icon: const Icon(Icons.sync),
              label: Text(_syncing ? 'Enviando...' : 'Sincronizar'),
            ),
          ],
        ),
        const SizedBox(height: 12),
        if (items.isEmpty)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(20),
              child: Text('Nenhum evento registrado nesta sessão.'),
            ),
          )
        else
          ...items.map((OfflinePassengerCommand cmd) {
            return Card(
              child: ListTile(
                leading: Icon(
                  cmd.status == PassengerCommandStatus.synced
                      ? Icons.cloud_done
                      : Icons.cloud_upload,
                  color: cmd.status == PassengerCommandStatus.synced ? Colors.green : Colors.indigo,
                ),
                title: Text(cmd.commandType),
                subtitle: Text(
                  '${cmd.clientEventId.substring(0, 8)} • ${cmd.deviceRecordedAt.toIso8601String()}',
                ),
                trailing: Text(cmd.status.name.toUpperCase()),
              ),
            );
          }),
      ],
    );
  }

  Widget _buildSosTab() {
    return Padding(
      padding: const EdgeInsets.all(20),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: <Widget>[
          const Icon(Icons.sos, size: 72, color: Colors.red),
          const SizedBox(height: 16),
          const Text(
            'Ajuda de Emergência (SOS)',
            style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 8),
          const Text(
            'Ao acionar o SOS, o motorista do veículo e a Central de Operações (CCO) recebem alerta prioritário imediato com sua localização.',
            textAlign: TextAlign.center,
            style: TextStyle(color: Colors.black54),
          ),
          const SizedBox(height: 24),
          SizedBox(
            width: double.infinity,
            height: 56,
            child: FilledButton.icon(
              style: FilledButton.styleFrom(backgroundColor: Colors.red.shade700),
              onPressed: _triggerSos,
              icon: const Icon(Icons.warning_amber_rounded),
              label: const Text('ACIONAR SOS AGORA'),
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final List<Widget> tabs = <Widget>[
      _buildMyTripTab(),
      _buildSyncTab(),
      _buildSosTab(),
    ];

    return Scaffold(
      appBar: AppBar(
        title: const Text('Minha Viagem'),
        actions: <Widget>[
          IconButton(
            tooltip: 'Sincronizar eventos',
            onPressed: _syncing ? null : _syncEvents,
            icon: Badge(
              isLabelVisible: _queue.pending.isNotEmpty,
              label: Text('${_queue.pending.length}'),
              child: const Icon(Icons.sync),
            ),
          ),
        ],
      ),
      body: tabs[_selectedTab],
      bottomNavigationBar: NavigationBar(
        selectedIndex: _selectedTab,
        onDestinationSelected: (int idx) => setState(() => _selectedTab = idx),
        destinations: const <NavigationDestination>[
          NavigationDestination(icon: Icon(Icons.directions_bus_filled), label: 'Viagem'),
          NavigationDestination(icon: Icon(Icons.cloud_sync), label: 'Sync'),
          NavigationDestination(icon: Icon(Icons.sos), label: 'SOS'),
        ],
      ),
    );
  }
}

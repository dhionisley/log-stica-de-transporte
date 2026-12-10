import 'dart:async';

import 'package:flutter/material.dart';

import '../core/driver_api_client.dart';
import '../core/driver_session.dart';
import '../core/offline_command_queue.dart';

class DriverHomeScreen extends StatefulWidget {
  const DriverHomeScreen({super.key});

  @override
  State<DriverHomeScreen> createState() => _DriverHomeScreenState();
}

class _DriverHomeScreenState extends State<DriverHomeScreen> {
  final DriverOfflineQueue _queue = DriverOfflineQueue();
  final DriverApiClient _apiClient = DriverApiClient();

  DriverSession _session = DriverSession.defaultPilot;
  int _selectedTab = 0;
  bool _syncing = false;
  bool _arrivedAtStop = false;
  int _waitRemainingSeconds = 300;
  Timer? _waitTimer;

  final Map<String, bool> _inspectionChecklist = <String, bool>{
    'Freios e luzes verificados': true,
    'Pneus calibrados e estepe ok': true,
    'Cintos de segurança íntegros': true,
    'Documentação do veículo e CNH válidos': true,
  };

  final List<Map<String, String>> _passengers = <Map<String, String>>[
    <String, String>{'id': 'pax-01', 'name': 'Ana Paula (Governança)', 'stop': 'Ponto Centro → Grand Hotel Atlântico', 'status': 'EXPECTED'},
    <String, String>{'id': 'pax-02', 'name': 'Bruno Silva (Garçom)', 'stop': 'Ponto Centro → Grand Hotel Atlântico', 'status': 'EXPECTED'},
    <String, String>{'id': 'pax-03', 'name': 'Carla Mendes (Cozinha)', 'stop': 'Ponto Centro → Resort Costa Azul', 'status': 'EXPECTED'},
  ];

  @override
  void dispose() {
    _waitTimer?.cancel();
    super.dispose();
  }

  void _showSnack(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  void _startOfficialWaitTimer() {
    _waitTimer?.cancel();
    setState(() {
      _arrivedAtStop = true;
      _waitRemainingSeconds = 300;
    });

    _queue.enqueue(
      commandType: 'STOP_ARRIVAL_RECORDED',
      payload: <String, dynamic>{
        'stopSequence': 1,
        'waitPolicySeconds': 300,
      },
    );

    _waitTimer = Timer.periodic(const Duration(seconds: 1), (Timer timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_waitRemainingSeconds <= 1) {
        timer.cancel();
        setState(() => _waitRemainingSeconds = 0);
      } else {
        setState(() => _waitRemainingSeconds -= 1);
      }
    });

    _showSnack('Chegada registrada na fila offline. Cronômetro oficial de 5 min iniciado.');
  }

  void _updatePassengerStatus(int index, String newStatus) {
    final Map<String, String> passenger = _passengers[index];
    setState(() {
      passenger['status'] = newStatus;
    });

    _queue.enqueue(
      commandType: newStatus == 'BOARDED'
          ? 'BOARDING_DRIVER_CONFIRMED'
          : newStatus == 'NO_SHOW'
              ? 'BOARDING_NO_SHOW_RECORDED'
              : 'DROPOFF_DRIVER_CONFIRMED',
      payload: <String, dynamic>{
        'passengerId': passenger['id'],
        'passengerName': passenger['name'],
        'status': newStatus,
      },
    );

    _showSnack('${passenger['name']}: status $newStatus salvo offline.');
  }

  void _submitInspection() {
    final bool allOk = _inspectionChecklist.values.every((bool ok) => ok);
    _queue.enqueue(
      commandType: 'VEHICLE_PRE_TRIP_INSPECTION',
      payload: <String, dynamic>{
        'approved': allOk,
        'checklist': Map<String, bool>.from(_inspectionChecklist),
      },
    );
    setState(() {});
    _showSnack(
      allOk
          ? 'Vistoria pré-viagem aprovada e enfileirada para sincronização.'
          : 'Vistoria com pendências registrada para revisão da central.',
    );
  }

  Future<void> _triggerSos() async {
    final OfflineDriverCommand cmd = _queue.enqueue(
      commandType: 'EMERGENCY_SOS_TRIGGERED',
      payload: <String, dynamic>{
        'priority': 'CRITICAL',
        'latitude': -23.55052,
        'longitude': -46.633308,
        'notes': 'Botão SOS acionado pelo motorista em operação',
      },
    );
    setState(() {});

    final bool sentImmediately = await _apiClient.dispatchSosDirect(
      session: _session,
      sosCommand: cmd,
    );
    if (sentImmediately) {
      _queue.markSynced(cmd.clientEventId);
      setState(() {});
      _showSnack('SOS enviado imediatamente à Central de Operações!');
    } else {
      _showSnack('Sem sinal agora: SOS salvo com prioridade crítica na fila offline.');
    }
  }

  Future<void> _syncQueue() async {
    if (_syncing) return;
    setState(() => _syncing = true);
    final SyncBatchSummary summary = await _apiClient.syncPendingQueue(
      session: _session,
      queue: _queue,
    );
    if (!mounted) return;
    setState(() => _syncing = false);
    _showSnack(summary.message);
  }

  String _formatSeconds(int totalSeconds) {
    final int minutes = totalSeconds ~/ 60;
    final int seconds = totalSeconds % 60;
    return '${minutes.toString().padLeft(2, '0')}:${seconds.toString().padLeft(2, '0')}';
  }

  Widget _buildActiveTripTab() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                const Text(
                  'Rota Centro → Grand Hotel Atlântico',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 6),
                Text(
                  'Motorista: ${_session.driverName} • Tenant ${_session.tenantId.substring(0, 8)}',
                  style: const TextStyle(color: Colors.black54, fontSize: 12),
                ),
                const SizedBox(height: 12),
                Row(
                  children: <Widget>[
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: _startOfficialWaitTimer,
                        icon: const Icon(Icons.pin_drop),
                        label: Text(_arrivedAtStop ? 'Reiniciar espera (5 min)' : 'Registrar Chegada'),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                      decoration: BoxDecoration(
                        color: _waitRemainingSeconds == 0
                            ? Colors.amber.shade100
                            : Colors.blue.shade50,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        _formatSeconds(_waitRemainingSeconds),
                        style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        const Text(
          'Lista de Embarque',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 8),
        ...List<Widget>.generate(_passengers.length, (int index) {
          final Map<String, String> pax = _passengers[index];
          final String status = pax['status'] ?? 'EXPECTED';
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: <Widget>[
                      Text(
                        pax['name'] ?? '',
                        style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
                      ),
                      Chip(label: Text(status)),
                    ],
                  ),
                  Text(pax['stop'] ?? '', style: const TextStyle(fontSize: 12, color: Colors.black54)),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    children: <Widget>[
                      FilledButton.tonal(
                        onPressed: () => _updatePassengerStatus(index, 'BOARDED'),
                        child: const Text('Embarcou'),
                      ),
                      OutlinedButton(
                        onPressed: _waitRemainingSeconds == 0
                            ? () => _updatePassengerStatus(index, 'NO_SHOW')
                            : null,
                        child: const Text('No-Show'),
                      ),
                      OutlinedButton(
                        onPressed: status == 'BOARDED'
                            ? () => _updatePassengerStatus(index, 'DROPPED_OFF')
                            : null,
                        child: const Text('Desembarcou'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          );
        }),
      ],
    );
  }

  Widget _buildInspectionTab() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        const Text(
          'Vistoria Pré-Viagem',
          style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 8),
        const Text(
          'Itens obrigatórios antes do despacho. Dados salvos offline com carimbo UTC.',
          style: TextStyle(color: Colors.black54),
        ),
        const SizedBox(height: 12),
        ..._inspectionChecklist.entries.map((MapEntry<String, bool> entry) {
          return CheckboxListTile(
            value: entry.value,
            title: Text(entry.key),
            onChanged: (bool? val) {
              setState(() => _inspectionChecklist[entry.key] = val ?? false);
            },
          );
        }),
        const SizedBox(height: 16),
        FilledButton.icon(
          onPressed: _submitInspection,
          icon: const Icon(Icons.fact_check),
          label: const Text('Registrar Vistoria'),
        ),
      ],
    );
  }

  Widget _buildSyncQueueTab() {
    final List<OfflineDriverCommand> commands = _queue.all;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: <Widget>[
            Text(
              'Fila Offline (${_queue.pending.length} pendentes)',
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
            ),
            FilledButton.icon(
              onPressed: _syncing ? null : _syncQueue,
              icon: const Icon(Icons.sync),
              label: Text(_syncing ? 'Sincronizando...' : 'Sincronizar'),
            ),
          ],
        ),
        const SizedBox(height: 12),
        if (commands.isEmpty)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(24),
              child: Text('Nenhum evento registrado nesta sessão.'),
            ),
          )
        else
          ...commands.map((OfflineDriverCommand cmd) {
            return Card(
              child: ListTile(
                leading: Icon(
                  cmd.status == OfflineCommandStatus.synced
                      ? Icons.cloud_done
                      : Icons.cloud_upload,
                  color: cmd.status == OfflineCommandStatus.synced ? Colors.green : Colors.orange,
                ),
                title: Text(cmd.commandType),
                subtitle: Text(
                  'ID: ${cmd.clientEventId.substring(0, 8)} • ${cmd.deviceRecordedAt.toIso8601String()}',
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
          const Icon(Icons.warning_amber_rounded, size: 72, color: Colors.red),
          const SizedBox(height: 16),
          const Text(
            'Emergência SOS Operacional',
            style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 8),
          const Text(
            'Envia alerta prioritário imediato à Central de Operações (CCO) com snapshot dos passageiros embarcados e coordenadas GPS. Funciona mesmo sem sinal (fila offline prioritária).',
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
              icon: const Icon(Icons.sos),
              label: const Text('ACIONAR EMERGÊNCIA SOS'),
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final List<Widget> tabs = <Widget>[
      _buildActiveTripTab(),
      _buildInspectionTab(),
      _buildSyncQueueTab(),
      _buildSosTab(),
    ];

    return Scaffold(
      appBar: AppBar(
        title: const Text('Transport Motorista'),
        actions: <Widget>[
          IconButton(
            tooltip: 'Sincronizar fila offline',
            onPressed: _syncing ? null : _syncQueue,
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
        onDestinationSelected: (int index) => setState(() => _selectedTab = index),
        destinations: const <NavigationDestination>[
          NavigationDestination(icon: Icon(Icons.directions_bus), label: 'Viagem'),
          NavigationDestination(icon: Icon(Icons.fact_check), label: 'Vistoria'),
          NavigationDestination(icon: Icon(Icons.cloud_sync), label: 'Sync'),
          NavigationDestination(icon: Icon(Icons.sos), label: 'SOS'),
        ],
      ),
    );
  }
}

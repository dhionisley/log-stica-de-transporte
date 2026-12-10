import 'package:flutter/material.dart';

import '../core/passenger_api_client.dart';
import '../core/passenger_offline_queue.dart';
import '../core/passenger_session.dart';

class HotelShiftItem {
  HotelShiftItem({
    required this.id,
    required this.hotelName,
    required this.department,
    required this.scheduleLabel,
    required this.status,
  });

  final String id;
  final String hotelName;
  final String department;
  final String scheduleLabel;
  String status; // OFFERED, ACCEPTED, IN_SERVICE, COMPLETED, REFUSED
}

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
  String _boardingState = 'PENDING_CONFIRMATION'; // PENDING_CONFIRMATION, CONFIRMED, CONTESTED, DROPPED_OFF, CANCELLED
  bool _syncing = false;
  AssignedVehicleSnapshot? _vehicle;

  final List<HotelShiftItem> _shifts = <HotelShiftItem>[
    HotelShiftItem(
      id: 'shift-hotel-01',
      hotelName: 'Grand Hotel Atlântico',
      department: 'Governança • Portaria de Serviço',
      scheduleLabel: 'Hoje • 07:00 às 15:00',
      status: 'ACCEPTED',
    ),
    HotelShiftItem(
      id: 'shift-hotel-02',
      hotelName: 'Resort Costa Azul',
      department: 'Eventos / A&B • Entrada Colaboradores',
      scheduleLabel: 'Amanhã • 14:00 às 22:00',
      status: 'OFFERED',
    ),
  ];

  bool get _canOperateService =>
      _boardingState == 'CONFIRMED' ||
      _boardingState == 'CONTESTED' ||
      _boardingState == 'DROPPED_OFF';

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

  void _respondShift(HotelShiftItem shift, bool accept) {
    setState(() {
      shift.status = accept ? 'ACCEPTED' : 'REFUSED';
    });
    _queue.enqueue(
      commandType: accept ? 'WORK_SERVICE_ACCEPTED' : 'WORK_SERVICE_REFUSED',
      payload: <String, dynamic>{
        'workServiceId': shift.id,
        'hotelName': shift.hotelName,
        'source': 'MOBILE_APP',
      },
    );
    _showSnack(
      accept
          ? 'Turno em ${shift.hotelName} aceito e salvo para sincronização.'
          : 'Turno em ${shift.hotelName} recusado.',
    );
  }

  void _startHotelService(HotelShiftItem shift) {
    if (!_canOperateService) {
      _showSnack(
        'Confirme (ou conteste) seu embarque na aba Transporte antes de iniciar o turno no hotel.',
      );
      return;
    }
    setState(() => shift.status = 'IN_SERVICE');
    _queue.enqueue(
      commandType: 'WORK_SERVICE_STARTED_GEOFENCE',
      payload: <String, dynamic>{
        'workServiceId': shift.id,
        'hotelName': shift.hotelName,
        'latitude': -22.9711,
        'longitude': -43.1822,
      },
    );
    _showSnack('Check-in realizado no geofence de ${shift.hotelName}. Bom turno!');
  }

  void _completeHotelService(HotelShiftItem shift) {
    setState(() => shift.status = 'COMPLETED');
    _queue.enqueue(
      commandType: 'WORK_SERVICE_COMPLETED_GEOFENCE',
      payload: <String, dynamic>{
        'workServiceId': shift.id,
        'hotelName': shift.hotelName,
      },
    );
    _showSnack('Turno encerrado em ${shift.hotelName}. Van de retorno disponível.');
  }

  void _confirmBoarding() {
    setState(() => _boardingState = 'CONFIRMED');
    _queue.enqueue(
      commandType: 'BOARDING_PASSENGER_CONFIRMED',
      payload: <String, dynamic>{
        'passengerId': _session.passengerId,
        'status': 'BOARDED',
      },
    );
    _showSnack('Embarque confirmado! Você já pode iniciar seu turno no hotel.');
  }

  void _contestBoarding() {
    setState(() => _boardingState = 'CONTESTED');
    _queue.enqueue(
      commandType: 'BOARDING_CONTESTED',
      payload: <String, dynamic>{
        'passengerId': _session.passengerId,
        'reason': 'Divergência reportada pelo trabalhador — turno mantido liberado',
      },
    );
    _showSnack('Contestação registrada para auditoria. Seu turno no hotel continua liberado.');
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
    _showSnack('Desembarque no hotel confirmado.');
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
    _showSnack('Cancelamento de transporte registrado.');
  }

  Future<void> _triggerSos() async {
    final OfflinePassengerCommand cmd = _queue.enqueue(
      commandType: 'PASSENGER_SOS_TRIGGERED',
      payload: <String, dynamic>{
        'priority': 'CRITICAL',
        'latitude': -22.9711,
        'longitude': -43.1822,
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
      _showSnack('Sem sinal agora: SOS salvo com prioridade crítica na fila offline.');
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

  Widget _buildShiftsTab() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        Text(
          'Olá, ${_session.employeeName}',
          style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 4),
        const Text(
          'Seus turnos nos hotéis parceiros. Aceite escalas e faça check-in ao chegar no hotel.',
          style: TextStyle(color: Colors.black54, fontSize: 13),
        ),
        if (!_canOperateService) ...<Widget>[
          const SizedBox(height: 12),
          Card(
            color: Colors.amber.shade50,
            child: const Padding(
              padding: EdgeInsets.all(12),
              child: Text(
                'Atenção: confirme seu embarque na aba "Transporte" para liberar o início do turno no hotel.',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
              ),
            ),
          ),
        ],
        const SizedBox(height: 12),
        ..._shifts.map((HotelShiftItem shift) {
          return Card(
            margin: const EdgeInsets.only(bottom: 12),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: <Widget>[
                      Expanded(
                        child: Text(
                          shift.hotelName,
                          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                        ),
                      ),
                      Chip(label: Text(shift.status)),
                    ],
                  ),
                  Text(shift.department, style: const TextStyle(fontSize: 13)),
                  const SizedBox(height: 4),
                  Text(
                    shift.scheduleLabel,
                    style: const TextStyle(fontSize: 12, color: Colors.black54),
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: <Widget>[
                      if (shift.status == 'OFFERED') ...<Widget>[
                        FilledButton(
                          onPressed: () => _respondShift(shift, true),
                          child: const Text('Aceitar Turno'),
                        ),
                        OutlinedButton(
                          onPressed: () => _respondShift(shift, false),
                          child: const Text('Recusar'),
                        ),
                      ],
                      if (shift.status == 'ACCEPTED')
                        FilledButton.icon(
                          onPressed: () => _startHotelService(shift),
                          icon: const Icon(Icons.login),
                          label: const Text('Iniciar Serviço no Hotel'),
                        ),
                      if (shift.status == 'IN_SERVICE')
                        FilledButton.tonalIcon(
                          onPressed: () => _completeHotelService(shift),
                          icon: const Icon(Icons.logout),
                          label: const Text('Finalizar Turno'),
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

  Widget _buildTransportTab() {
    final int remainingMinutes = _cancellationDeadline
        .difference(DateTime.now())
        .inMinutes
        .clamp(0, 30);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        const Text(
          'Meu Transporte para o Hotel',
          style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 4),
        const Text(
          'Privacidade ativa: você vê apenas a van atribuída à sua própria escala.',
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
                      'Van Atribuída',
                      style: TextStyle(fontWeight: FontWeight.w600, fontSize: 16),
                    ),
                    Chip(label: Text(_boardingState)),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  _vehicle != null
                      ? 'Placa ${_vehicle!.plate} • Status: ${_vehicle!.status} • Chegada em ${_vehicle!.etaMinutes} min'
                      : 'Van executiva a caminho do ponto de encontro (atualize para ver posição ao vivo).',
                  style: const TextStyle(fontSize: 13),
                ),
                const SizedBox(height: 12),
                Text(
                  'Cancelamento permitido por mais $remainingMinutes min.',
                  style: const TextStyle(fontSize: 12, color: Colors.black54),
                ),
                const SizedBox(height: 16),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: <Widget>[
                    FilledButton.icon(
                      onPressed: _boardingState == 'PENDING_CONFIRMATION'
                          ? _confirmBoarding
                          : null,
                      icon: const Icon(Icons.check_circle_outline),
                      label: const Text('Confirmar Embarque'),
                    ),
                    OutlinedButton(
                      onPressed: _boardingState == 'PENDING_CONFIRMATION'
                          ? _contestBoarding
                          : null,
                      child: const Text('Contestar Embarque'),
                    ),
                    FilledButton.tonalIcon(
                      onPressed: _boardingState == 'CONFIRMED' ? _confirmDropoff : null,
                      icon: const Icon(Icons.hotel),
                      label: const Text('Desembarque no Hotel'),
                    ),
                    OutlinedButton(
                      onPressed:
                          _boardingState == 'PENDING_CONFIRMATION' && remainingMinutes > 0
                              ? _cancelOwnRide
                              : null,
                      child: const Text('Cancelar'),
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
          label: const Text('Atualizar Posição da Van'),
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
              'Meus Registros (${_queue.pending.length} pendentes)',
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
              child: Text('Nenhum registro salvo offline nesta sessão.'),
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
            'Aciona imediatamente o motorista da van e a central da operadora com sua localização.',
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
      _buildShiftsTab(),
      _buildTransportTab(),
      _buildSyncTab(),
      _buildSosTab(),
    ];

    return Scaffold(
      appBar: AppBar(
        title: const Text('App do Trabalhador'),
        actions: <Widget>[
          IconButton(
            tooltip: 'Sincronizar registros',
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
          NavigationDestination(icon: Icon(Icons.hotel), label: 'Turnos'),
          NavigationDestination(icon: Icon(Icons.directions_bus_filled), label: 'Transporte'),
          NavigationDestination(icon: Icon(Icons.cloud_sync), label: 'Sync'),
          NavigationDestination(icon: Icon(Icons.sos), label: 'SOS'),
        ],
      ),
    );
  }
}

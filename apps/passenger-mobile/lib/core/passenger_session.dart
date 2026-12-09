class PassengerSession {
  const PassengerSession({
    required this.apiBaseUrl,
    required this.tenantId,
    required this.passengerId,
    required this.employeeName,
    this.accessToken,
  });

  final String apiBaseUrl;
  final String tenantId;
  final String passengerId;
  final String employeeName;
  final String? accessToken;

  static const PassengerSession defaultPilot = PassengerSession(
    apiBaseUrl: 'http://10.0.2.2:3000/internal/api/v1',
    tenantId: '00000000-0000-4000-8000-000000000001',
    passengerId: '00000000-0000-4000-8000-000000000201',
    employeeName: 'Colaborador Piloto',
  );
}

class DriverSession {
  const DriverSession({
    required this.apiBaseUrl,
    required this.tenantId,
    required this.driverId,
    required this.driverName,
    this.accessToken,
  });

  final String apiBaseUrl;
  final String tenantId;
  final String driverId;
  final String driverName;
  final String? accessToken;

  DriverSession copyWith({
    String? apiBaseUrl,
    String? tenantId,
    String? driverId,
    String? driverName,
    String? accessToken,
  }) {
    return DriverSession(
      apiBaseUrl: apiBaseUrl ?? this.apiBaseUrl,
      tenantId: tenantId ?? this.tenantId,
      driverId: driverId ?? this.driverId,
      driverName: driverName ?? this.driverName,
      accessToken: accessToken ?? this.accessToken,
    );
  }

  static const DriverSession defaultPilot = DriverSession(
    apiBaseUrl: 'http://10.0.2.2:3000/internal/api/v1',
    tenantId: '00000000-0000-4000-8000-000000000001',
    driverId: '00000000-0000-4000-8000-000000000101',
    driverName: 'Motorista Piloto',
  );
}

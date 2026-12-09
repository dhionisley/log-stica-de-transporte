'use client';

import React, { useMemo, useState } from 'react';
import { Compass, Gauge, MapPin, Navigation, Radio } from 'lucide-react';

export interface FleetMapVehicle {
  vehicleId: string;
  fleetCode: string;
  plate: string;
  status: string;
  tripId?: string;
  latitude?: number;
  longitude?: number;
  speedMps?: number;
  recordedAtDevice?: string;
}

interface LiveOperationsMapProps {
  vehicles: FleetMapVehicle[];
  criticalAlertsCount: number;
}

interface ProjectedPoint {
  vehicle: FleetMapVehicle;
  x: number;
  y: number;
  hasGps: boolean;
}

export function LiveOperationsMap({ vehicles, criticalAlertsCount }: LiveOperationsMapProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const projected = useMemo<ProjectedPoint[]>(() => {
    const withCoords = vehicles.filter(
      (v) => typeof v.latitude === 'number' && typeof v.longitude === 'number',
    );

    const minLat = withCoords.length > 0 ? Math.min(...withCoords.map((v) => v.latitude!)) : -23.62;
    const maxLat = withCoords.length > 0 ? Math.max(...withCoords.map((v) => v.latitude!)) : -23.50;
    const minLon = withCoords.length > 0 ? Math.min(...withCoords.map((v) => v.longitude!)) : -46.70;
    const maxLon = withCoords.length > 0 ? Math.max(...withCoords.map((v) => v.longitude!)) : -46.58;

    const latSpan = Math.max(maxLat - minLat, 0.02);
    const lonSpan = Math.max(maxLon - minLon, 0.02);

    return vehicles.map((vehicle, index) => {
      const hasGps = typeof vehicle.latitude === 'number' && typeof vehicle.longitude === 'number';
      if (!hasGps) {
        const col = index % 4;
        const row = Math.floor(index / 4);
        return {
          vehicle,
          x: 16 + col * 22,
          y: 24 + (row % 3) * 24,
          hasGps: false,
        };
      }

      const normX = (vehicle.longitude! - minLon) / lonSpan;
      const normY = 1 - (vehicle.latitude! - minLat) / latSpan;
      return {
        vehicle,
        x: Math.min(90, Math.max(10, 12 + normX * 76)),
        y: Math.min(86, Math.max(14, 14 + normY * 70)),
        hasGps: true,
      };
    });
  }, [vehicles]);

  const selected =
    projected.find((p) => p.vehicle.vehicleId === selectedId)?.vehicle ??
    projected[0]?.vehicle ??
    null;

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Compass className="h-4 w-4 text-blue-600" />
            <span>Mapa Tático de Frota (`/operations/vehicles`)</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Projeção georreferenciada em tempo real dos veículos monitorados do tenant.
          </p>
        </div>

        <div className="flex items-center gap-3 text-[11px] font-medium">
          <span className="inline-flex items-center gap-1.5 text-emerald-700">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            Em operação ({vehicles.filter((v) => Boolean(v.tripId)).length})
          </span>
          <span className="inline-flex items-center gap-1.5 text-blue-700">
            <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
            Disponível ({vehicles.filter((v) => !v.tripId).length})
          </span>
          {criticalAlertsCount > 0 && (
            <span className="inline-flex items-center gap-1.5 text-red-700 font-semibold">
              <span className="h-2.5 w-2.5 rounded-full bg-red-600 animate-ping" />
              {criticalAlertsCount} Crítico(s)
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3">
        <div className="lg:col-span-2 bg-slate-950 relative min-h-[300px] p-4">
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="w-full h-72 rounded-xl border border-slate-800 bg-slate-900/90"
            aria-label="Mapa operacional de veículos"
          >
            {/* Grade de coordenadas */}
            {[20, 40, 60, 80].map((line) => (
              <g key={line}>
                <line
                  x1={line}
                  y1={0}
                  x2={line}
                  y2={100}
                  stroke="#1e293b"
                  strokeWidth="0.3"
                  strokeDasharray="1.2 1.2"
                />
                <line
                  x1={0}
                  y1={line}
                  x2={100}
                  y2={line}
                  stroke="#1e293b"
                  strokeWidth="0.3"
                  strokeDasharray="1.2 1.2"
                />
              </g>
            ))}

            {/* Corredores de referência */}
            <path
              d="M 8 78 Q 35 55 52 46 T 92 22"
              fill="none"
              stroke="#334155"
              strokeWidth="0.9"
            />
            <path
              d="M 15 18 Q 48 38 66 64 T 88 84"
              fill="none"
              stroke="#1e293b"
              strokeWidth="0.7"
            />

            {projected.map(({ vehicle, x, y, hasGps }) => {
              const isSelected = selected?.vehicleId === vehicle.vehicleId;
              const inTrip = Boolean(vehicle.tripId);
              const fill = inTrip ? '#10b981' : hasGps ? '#3b82f6' : '#64748b';
              return (
                <g
                  key={vehicle.vehicleId}
                  onClick={() => setSelectedId(vehicle.vehicleId)}
                  className="cursor-pointer"
                >
                  {isSelected && (
                    <circle
                      cx={x}
                      cy={y}
                      r={4.2}
                      fill="none"
                      stroke="#60a5fa"
                      strokeWidth="0.6"
                    />
                  )}
                  <circle cx={x} cy={y} r={2.3} fill={fill} stroke="#0f172a" strokeWidth="0.5" />
                  <text
                    x={x}
                    y={y - 3.6}
                    textAnchor="middle"
                    fill="#e2e8f0"
                    fontSize="2.8"
                    fontFamily="monospace"
                  >
                    {vehicle.plate}
                  </text>
                </g>
              );
            })}
          </svg>

          {vehicles.length === 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 pointer-events-none">
              <MapPin className="h-7 w-7 text-slate-500 mb-2" />
              <p className="text-xs font-semibold text-slate-300">
                Nenhum veículo na projeção do mapa ainda
              </p>
              <p className="text-[11px] text-slate-400 mt-1 max-w-sm">
                Cadastre veículos em Frota ou envie posições GPS via `/tracking/positions` para visualizar a telemetria aqui.
              </p>
            </div>
          )}
        </div>

        <div className="p-5 bg-slate-50 border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col justify-between gap-4">
          {selected ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-semibold uppercase text-slate-400">
                    Veículo Selecionado
                  </p>
                  <p className="text-lg font-bold font-mono text-slate-900">{selected.plate}</p>
                  <p className="text-xs text-slate-500">Frota: {selected.fleetCode}</p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                  {selected.status}
                </span>
              </div>

              <dl className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between py-1.5 border-b border-slate-200/70">
                  <dt className="text-slate-500 flex items-center gap-1.5">
                    <Navigation className="h-3.5 w-3.5 text-blue-600" />
                    Coordenadas
                  </dt>
                  <dd className="font-mono text-slate-800">
                    {typeof selected.latitude === 'number' && typeof selected.longitude === 'number'
                      ? `${selected.latitude.toFixed(4)}, ${selected.longitude.toFixed(4)}`
                      : 'Sem fix GPS'}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-slate-200/70">
                  <dt className="text-slate-500 flex items-center gap-1.5">
                    <Gauge className="h-3.5 w-3.5 text-emerald-600" />
                    Velocidade
                  </dt>
                  <dd className="font-mono text-slate-800">
                    {typeof selected.speedMps === 'number'
                      ? `${Math.round(selected.speedMps * 3.6)} km/h`
                      : '0 km/h'}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-slate-200/70">
                  <dt className="text-slate-500 flex items-center gap-1.5">
                    <Radio className="h-3.5 w-3.5 text-indigo-600" />
                    Viagem Ativa
                  </dt>
                  <dd className="font-mono text-slate-800">
                    {selected.tripId ? selected.tripId.slice(0, 8) : 'Livre'}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="text-xs text-slate-500 my-auto text-center">
              Clique em um veículo no mapa para inspecionar telemetria, velocidade e vínculo de viagem.
            </div>
          )}

          <p className="text-[11px] text-slate-400">
            Atualização automática sincronizada com o endpoint de telemetria multitenant.
          </p>
        </div>
      </div>
    </section>
  );
}

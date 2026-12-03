import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { http } from "@/lib/axios"
import {
  idBahan,
  mapPesanChat,
  mapPerkiraan,
  parseNumericId,
  type ChatResponseDto,
  type ForecastResultDto,
  type InferenceLogDto,
  type MetrikModelApi,
  type StockMovementDto,
} from "@/api/mappers"
import type { Bahan, DampakFitur, MetrikModel, Perkiraan, RiwayatPemakaian } from "@/types/domain"
import { qk } from "./query-keys"

/** Rekap harian didefinisikan di operations.ts (butuh gabungan /recaps + /shifts + /ingredients). */
export { useRecaps, useRecap } from "./operations"

/** Perkiraan belanja: POST /forecast (Express menyusun input FastAPI sendiri; hanya H+1 didukung). */
export function useForecast(targetDate?: string) {
  return useQuery({
    queryKey: qk.forecast(targetDate),
    queryFn: async (): Promise<Perkiraan> => {
      const res = await http.post<ForecastResultDto>("/forecast", targetDate ? { targetDate } : {})
      const bahan = await http.get<{ id: number; unit: string }[]>("/ingredients").then((r) => r.data)
      const byId = new Map(bahan.map((b) => [idBahan(b.id), { satuan: b.unit as Bahan["satuan"], presisi: 0 as const }]))
      return mapPerkiraan(res.data, byId as never)
    },
    retry: 1,
    staleTime: 5 * 60_000,
  })
}

/**
 * Riwayat pemakaian harian untuk grafik: OpenAPI /forecast/history berisi log inferensi,
 * bukan deret pakai harian, jadi deret 14 hari diturunkan dari /stock/movements?type=SALE.
 */
export function useForecastHistory(bahanId: string | null) {
  return useQuery({
    queryKey: [...qk.forecastHistory(14), bahanId ?? ""] as const,
    queryFn: async (): Promise<RiwayatPemakaian[]> => {
      const res = await http.get<StockMovementDto[]>("/stock/movements", {
        params: { ingredientId: parseNumericId(bahanId ?? "0"), type: "SALE" },
      })
      const perHari = new Map<string, number>()
      for (const m of res.data) {
        const hari = m.createdAt.slice(0, 10)
        perHari.set(hari, (perHari.get(hari) ?? 0) + Math.abs(m.quantity))
      }
      return [...perHari.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([tanggal, aktual]) => ({ tanggal, aktual }))
    },
    enabled: !!bahanId,
    retry: 1,
  })
}

/** Log inferensi forecast terakhir. */
export function useForecastLog(limit = 10) {
  return useQuery({
    queryKey: qk.forecastHistory(limit),
    queryFn: () => http.get<InferenceLogDto[]>("/forecast/history", { params: { limit } }).then((r) => r.data),
    retry: 1,
  })
}

/**
 * Evaluasi model. /forecast/metrics tidak ada di OpenAPI backend; metrik utama (metrics,
 * modelComparison) ikut hasil POST /forecast. Hook ini tetap menyediakan bentuk lama untuk
 * halaman Evaluasi, mock-only bila backend belum menyiapkannya.
 */
export function useForecastMetrics(forecast?: { metrics?: MetrikModelApi; modelComparison?: MetrikModelApi[] }) {
  return useQuery({
    queryKey: qk.forecastMetrics,
    queryFn: async (): Promise<{ model: MetrikModel[]; dampakFitur: DampakFitur[] }> => {
      const res = await http.get<{ model: MetrikModelApi[]; dampakFitur: DampakFitur[] }>("/forecast/metrics")
      const model = (forecast?.modelComparison ?? res.data.model).map((m) => ({
        nama: m.name,
        konfigurasi: (m.features ?? []).join(", ") || "Baseline",
        mae: m.mae,
        rmse: m.rmse,
        terbaik: m.name === forecast?.metrics?.name,
      }))
      return { model, dampakFitur: res.data.dampakFitur ?? [] }
    },
    retry: 1,
    staleTime: 30 * 60_000,
  })
}

export function useChatHistory(sesiId?: string) {
  return useQuery({
    queryKey: qk.chat(sesiId),
    queryFn: () =>
      http
        .get<InferenceLogDto[]>("/chat/history", { params: { sessionId: sesiId } })
        .then((r) => r.data.map(mapPesanChat)),
    retry: 1,
  })
}

export function useSendChat() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { message: string; sessionId?: string }) =>
      http.post<ChatResponseDto>("/chat", b, { timeout: 30_000 }).then((r) => r.data),
    onSuccess: (msg) => qc.invalidateQueries({ queryKey: qk.chat(msg.sessionId) }),
  })
}

---
tipo: bitacora
titulo: El encargo a un agente era más corto que el plan aprobado
estado: vigente
revisado: 2026-12-08
fecha: 2026-12-08
agente: conductor
detectado_por: el-propio-agente
severidad: retrabajo
regla_en: solo-bitacora
---
# El encargo a un agente era más corto que el plan aprobado

## Qué pasó
El conductor encargó a un modelo pequeño «solo documentación» para un carril cuyo plan aprobado también retiraba código (el transporte stdio del MCP). El agente de implementación se detuvo al notar la diferencia, y el carril se volvió a lanzar con el alcance completo.

## Causa
El encargo se resumió de memoria y recortó el plan en lugar de citarlo, así que dejó de coincidir con lo aprobado.

## Cómo se detectó
Lo detectó el agente de implementación, que comparó el encargo con el plan y se detuvo en vez de ejecutar un alcance menor.

## Regla que deja
Un encargo cita la sección del plan como autoridad y nunca la estrecha en silencio; si el alcance cambia, se dice y se pide aprobación.

## Evidencia
El alcance completo del carril consta en [ADR 0035](../../../decisions/0035-mcp-solo-http.md) y en el commit `29f754d`. La parada y el nuevo lanzamiento: sin rastro en el repositorio.

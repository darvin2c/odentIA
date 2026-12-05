/**
 * Las conexiones que el servidor de gestorIA abre con el rol dueño (`gestoria`). Ese rol tiene
 * `CONNECTION LIMIT 10` (`gestoria/infra/create-database.sh`): la suma de estos tamaños debe
 * quedar por debajo, con holgura para las migraciones del despliegue y una consola de soporte.
 * `db-pools.test.ts` lo comprueba contra el script.
 */
export const OWNER_POOLS = {
  /** Consultas de los workers, webhooks y envíos. Las esperas hacen cola, no fallan. */
  work: 3,
  /** Guardado de fotos de las conversaciones de Sofi (`AppDeps.lockDb`): poco y en serie. */
  conversations: 1,
  /** Candados de los trabajos periódicos: cada uno retiene una conexión mientras corre. */
  workerLocks: 2,
  /** Candados de las conversaciones de los chats: nunca ocupan las conexiones que ejecutan los envíos. */
  chatLocks: 2,
} as const

/** Lo que puede abrir el servidor con el rol dueño. */
export const OWNER_POOLS_TOTAL = Object.values(OWNER_POOLS).reduce((sum, n) => sum + n, 0)

import { z } from "zod"

export const PrincipalIdSchema = z.string().trim().min(1).max(256).brand<"PrincipalId">()
export type PrincipalId = z.infer<typeof PrincipalIdSchema>

export const TenantIdSchema = z.string().trim().min(1).max(256).brand<"TenantId">()
export type TenantId = z.infer<typeof TenantIdSchema>

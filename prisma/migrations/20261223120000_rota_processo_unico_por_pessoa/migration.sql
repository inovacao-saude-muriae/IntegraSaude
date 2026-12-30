-- ROT-3 — Rota dos Processos Administrativos: unicidade do número de processo
-- POR PESSOA (alternativa A).
--
-- Regra: a mesma pessoa (pessoa_cpf) não pode ter o mesmo número de processo
-- duas vezes. O mesmo número em OUTRA pessoa continua aceito. O número é
-- comparado normalizado (trim + espaços colapsados), a mesma expressão usada
-- por `validarDados` em rota/actions.js.
--
-- NÃO APLICAR sem autorização expressa. Nada aqui exclui ou reescreve dados:
-- se houver duplicidade legada, a criação do índice falha e a migração inteira
-- é revertida (nada é alterado em silêncio).

CREATE UNIQUE INDEX IF NOT EXISTS "uq_rota_processo_pessoa_numero"
  ON "public"."rota_processos" (
    "pessoa_cpf",
    (regexp_replace(btrim("numero_processo"), '\s+', ' ', 'g'))
  );

COMMENT ON INDEX "public"."uq_rota_processo_pessoa_numero" IS
  'ROT-3: número de processo único por pessoa na Rota (normalizado: trim + espaços colapsados). O mesmo número em outra pessoa é permitido.';

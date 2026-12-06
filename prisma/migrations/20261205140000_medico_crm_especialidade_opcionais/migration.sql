-- Importação de médicos por planilha: CRM e Especialidade são opcionais.
-- Quando a planilha não traz um dos dois, o campo fica em branco (string vazia),
-- então as colunas passam a aceitar vazio. Continuam NOT NULL: o registro
-- sempre existe, só o conteúdo pode ser "".
ALTER TABLE "regula_medicos" ALTER COLUMN "crm" DROP NOT NULL;
ALTER TABLE "regula_medicos" ALTER COLUMN "uf_crm" DROP NOT NULL;
ALTER TABLE "regula_medicos" ALTER COLUMN "especialidade" DROP NOT NULL;

"use client";

import { Suspense, useState, useEffect, useMemo } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import styles from "./Sidebar.module.css";

// Cópia local dos códigos de módulo (NÃO importar @/lib/permissions: regra da
// DAL — Client Components não importam esse módulo). Usada só para legibilidade.
const MODULOS_UI = {
  REGULACAO: "REGULACAO",
  FARMACIA: "FARMACIA",
  PROCESSOS: "PROCESSOS",
  JUNTA: "JUNTA",
  CCZ: "CCZ",
};

const menuSections = [
  {
    items: [
      {
        name: "Início",
        path: "/",
        icon: (
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 9.5 12 3l9 6.5" />
            <path d="M5 10v10a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V10" />
          </svg>
        ),
      },
    ],
  },
  {
    items: [
      {
        name: "Regulação",
        path: "/regulacao",
        isDropdown: true,
        moduloRequerido: "REGULACAO",
        icon: (
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-4 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" />
            <path d="M8 9h8" />
            <path d="M8 12.5h5" />
          </svg>
        ),
        subItems: [
          // Dashboard: mesmo lugar da Auditoria de Alterações (substitui o antigo).
          { name: "Dashboard", tab: "DASHBOARD", visivelSe: "REGULACAO" },
          { name: "Novo Pedido", tab: "NOVO_PEDIDO", visivelSe: "REGULACAO" },
          { name: "Lista de Espera", tab: "LISTA_ESPERA", visivelSe: "REGULACAO" },
          { name: "Liberados", tab: "LIBERADOS", visivelSe: "REGULACAO" },
          { name: "Financeiro", tab: "FINANCEIRO", visivelSe: "REGULACAO_ADMIN" },
          { name: "separator", isSeparator: true, visivelSe: "REGULACAO" },          
          // Auditoria: GESTOR ou ADMIN da Regulação (regra revisada).
          { name: "Auditoria de Alterações", tab: "AUDITORIA", visivelSe: "REGULACAO_ADMIN" },
        ],
      },
    ],
  },
  {
    items: [
      {
        name: "Câmara Técnica",
        path: "/camara-tecnica",
        isDropdown: true,
        moduloRequerido: null,
        icon: (
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 3v18" />
            <path d="M7 21h10" />
            <path d="M4 7h16" />
            <path d="M4 7 2 13h4L4 7Z" />
            <path d="M20 7l-2 6h4l-2-6Z" />
            <circle cx="12" cy="3.5" r="1.2" />
          </svg>
        ),
        subItems: [
          {
            name: "Farmácia Judicial",
            tab: "FARMACIA_JUDICIAL",
            path: "/camara-tecnica/farmacia-judicial",
            isNestedDropdown: true,
            visivelSe: "FARMACIA",
            nestedItems: [
              // Dashboard é o primeiro item da Farmácia Judicial.
              { name: "Dashboard", subTab: "DASHBOARD" },
              { name: "Novo Processo", subTab: "PACIENTES" },
              { name: "Estoque", subTab: "ESTOQUE" },
              { name: "Dispensação", subTab: "DISPENSACAO" },
              { name: "separator", isSeparator: true },
              { name: "Relatórios", subTab: "RELATORIOS" },
            ],
          },
          {
            // Processos Judiciais é um grupo de 3 subitens diretos, sem nível
            // intermediário: Novo Processo, Realizar Bloqueio e Dashboard.
            name: "Processos Judiciais",
            tab: "PROCESSOS",
            path: "/camara-tecnica/processos",
            isNestedDropdown: true,
            visivelSe: "PROCESSOS",
            nestedItems: [
              {
                name: "Dashboard",
                path: "/camara-tecnica/processos/dashboard",
                visivelSe: "PROCESSOS",
              },
              {
                name: "Novo Processo",
                path: "/camara-tecnica/processos",
                visivelSe: "PROCESSOS",
              },
              {
                name: "Realizar Bloqueio",
                path: "/camara-tecnica/processos/bloqueio",
                visivelSe: "PROCESSOS",
              },
              
            ],
          },
          // Processos Administrativos: área separada, com funcionalidade
          // própria (Rota). Mesmo módulo PROCESSOS, permissão própria.
          {
            name: "Processos Administrativos",
            path: "/camara-tecnica/processos-administrativos",
            isNestedDropdown: true,
            visivelSe: "PROCESSOS",
            nestedItems: [
              {
                name: "Rota",
                path: "/camara-tecnica/processos-administrativos/rota",
                visivelSe: "PROCESSOS",
              },
            ],
          },
        ],
      },
    ],
  },
  {
    items: [
      {
        name: "Junta Reguladora",
        path: "/junta-reguladora",
        isDropdown: true,
        moduloRequerido: "JUNTA",
        icon: (
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            <path d="M17.5 15.5h4" />
            <path d="M17.5 18.5h4" />
          </svg>
        ),
        subItems: [
          { name: "Dashboard", tab: "DASHBOARD", visivelSe: "JUNTA" },
          { name: "Novo Pedido", tab: "CADASTRO", visivelSe: "JUNTA" },
           {
            name: "Serviços",
            tab: "SERVICOS",
            isNestedDropdown: true,
            visivelSe: "JUNTA",
            nestedItems: [
              // Os sub-itens da Junta NÃO são mais uma lista fixa de códigos
              // ("CAEE", "APAE"...): são os serviços cadastrados em
              // `junta_servicos`, derivados do vínculo do usuário em
              // construirMenu (ver `subServicosJunta`). Cada item carrega só o
              // `nomeServico` canônico; `subTab` e `servicoId` são preenchidos
              // na hora de montar o menu.
              
              { visivelSe: "JUNTA_SUBSERVICO", nomeServico: "CAEE" },
              { visivelSe: "JUNTA_SUBSERVICO", nomeServico: "APAE" },
              { visivelSe: "JUNTA_SUBSERVICO", nomeServico: "Ambulatório" },
              { visivelSe: "JUNTA_SUBSERVICO", nomeServico: "Centro de Especialidades" },
            ],
          },
          { name: "separator", isSeparator: true, visivelSe: "JUNTA" },
          { name: "Prontuário", tab: "RELATORIO", visivelSe: "JUNTA_ADMIN" },
          
         
        ],
      },
    ],
  },
  {
    items: [
      {
        name: "CCZ",
        path: "/ccz",
        isDropdown: true,
        moduloRequerido: "CCZ",
        icon: (
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="11" cy="4" r="2" />
            <circle cx="18" cy="8" r="2" />
            <circle cx="20" cy="16" r="2" />
            <path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z" />
          </svg>
        ),
        subItems: [
          // Dashboard é o primeiro item do CCZ.
          { name: "Dashboard", tab: "DASHBOARD", visivelSe: "CCZ" },
          { name: "Procedimentos", tab: "PROCEDIMENTOS", visivelSe: "CCZ" },
          {
            name: "Zoonoses",
            tab: "ZOONOSES",
            isNestedDropdown: true,
            visivelSe: "CCZ",
            nestedItems: [
              { name: "Esporotricose", path: "/ccz?tab=ESPOROTRICOSE", visivelSe: "CCZ" },
              { name: "Leishmaniose", path: "/ccz?tab=LEISHMANIOSE", visivelSe: "CCZ" },
              {
                name: "Ficha de Fiscalização",
                path: "/ccz?tab=FICHA_FISCALIZACAO",
                visivelSe: "CCZ",
              },
              { name: "Ficha GRS", path: "/ccz?tab=FICHA_GRS", visivelSe: "CCZ" },
            ],
          },
          {
            name: "Denúncias",
            tab: "DENUNCIAS",
            isNestedDropdown: true,
            visivelSe: "CCZ",
            nestedItems: [
              { name: "Animais agressivos", path: "/ccz?tab=DENUNCIA_AGRESSIVO", visivelSe: "CCZ" },
              { name: "Animais doentes", path: "/ccz?tab=DENUNCIA_DOENTE", visivelSe: "CCZ" },
            ],
          },
          { name: "Agenda", tab: "AGENDA", visivelSe: "CCZ" },
        ],
      },
    ],
  },
  {
    items: [
      {
        name: "Gerenciamento",
        path: "/admin/gerenciamento",
        isDropdown: true,
        moduloRequerido: null,
        icon: (
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="5" y="4" width="14" height="17" rx="2" />
            <path d="M9 4V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1" />
            <path d="M9 10h6" />
            <path d="M9 14h6" />
            <path d="M9 18h3" />
          </svg>
        ),
        subItems: [
          // ── Gerenciamento (reorganizado): cada item tem seu próprio gate. ──
          {
            name: "Pacientes",
            path: "/gerenciamento/pessoas",
            tab: "PESSOAS",
            visivelSe: "PACIENTE_GERAL",
          },
          {
            name: "Médicos",
            path: "/gerenciamento/medicos",
            tab: "MEDICOS",
            visivelSe: "REGULACAO_ADMIN",
          },
          {
            name: "Unidade Básica de Saúde",
            path: "/gerenciamento/ubs",
            tab: "UBS",
            visivelSe: "REGULACAO_ADMIN",
          },
          {
            name: "Exames e Procedimentos",
            path: "/gerenciamento/exames-procedimentos",
            tab: "PROCEDIMENTOS",
            visivelSe: "REGULACAO",
          },
          {
            name: "Medicamentos",
            path: "/gerenciamento/medicamentos",
            tab: "MEDICAMENTOS",
            visivelSe: "FARMACIA",
          },
          {
            name: "Serviços e Especialidades",
            path: "/gerenciamento/servicos-especialidades",
            tab: "SERVICOS_ESPECIALIDADES",
            visivelSe: "JUNTA",
          },
          {
            // Catálogo PRÓPRIO da área Processos (Câmara Técnica), apresentado
            // aqui por organização de menu. Os dados continuam sendo de
            // PROCESSOS: quem não tem vínculo/permissão no módulo não entra —
            // estar no Gerenciamento não concede acesso.
            name: "Especialidades e Procedimentos",
            path: "/gerenciamento/especialidades-procedimentos",
            tab: "CATALOGO_PROCESSOS",
            visivelSe: "CATALOGO_PROCESSOS",
          },
          {
            // Tutor é dado do CCZ: entra pela permissão do módulo CCZ, sem
            // exigir vínculo com Gestão Geral nem com outros módulos.
            name: "Tutor",
            path: "/gerenciamento/tutores",
            tab: "TUTORES",
            visivelSe: "TUTORES",
          },
          {
            // Animais: item do GERENCIAMENTO, como os demais cadastros. Abre a
            // tela de trabalho do CCZ (/ccz?tab=ANIMAIS), com as abas
            // "Consultar Animais" e "Novo Animal" — é lá que o cadastro
            // acontece, com o tutor do cadastro central.
            name: "Animais",
            path: "/ccz?tab=ANIMAIS",
            tab: "ANIMAIS",
            visivelSe: "CCZ",
          },
          {
            name: "Termos",
            path: "/gerenciamento/termos",
            tab: "TERMOS",
            visivelSe: "CCZ",
          },
          {
            name: "Usuários do Sistema",
            path: "/gerenciamento/usuarios",
            tab: "USUARIOS",
            visivelSe: "GESTOR",
          },
          {
            name: "Relatórios Gerais",
            path: "/gerenciamento/relatorios",
            tab: "RELATORIOS",
            visivelSe: "GESTOR",
          },
        ],
      },
    ],
  },
];

// Ícone pequeno para itens de submenu, escolhido por palavra-chave do nome.
// Cada grupo tem SÍMBOLO PRÓPRIO: dois itens do mesmo módulo não compartilham
// ícone (ex.: Estoque é caixa, Dispensação é comprimido, Farmacêuticos é frasco).
function subIcon(nome = "") {
  const n = nome.toLowerCase();
  const props = {
    width: 15,
    height: 15,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  };
  const svg = (children) => <svg {...props}>{children}</svg>;

  // ── Regulação ────────────────────────────────────────────────────────────
  if (n.includes("dashboard") || n.includes("painel"))
    return svg(<><rect x="3" y="3" width="7" height="9" /><rect x="14" y="3" width="7" height="5" /><rect x="14" y="12" width="7" height="9" /><rect x="3" y="16" width="7" height="5" /></>);
  if (n.includes("novo pedido"))
    return svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M12 12v6" /><path d="M9 15h6" /></>);
  if (n.includes("lista de espera") || n.includes("espera"))
    return svg(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>);
  if (n.includes("liberad"))
    return svg(<><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><path d="m9 11 3 3L22 4" /></>);
  if (n.includes("financeiro"))
    return svg(<><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 12h.01" /><path d="M18 12h.01" /></>);
  if (n.includes("auditoria"))
    return svg(<><path d="M9 2h6a2 2 0 0 1 2 2v1H7V4a2 2 0 0 1 2-2Z" /><path d="M17 4h2a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="m8.5 13 2.5 2.5L16 10" /></>);

  // ── Junta Reguladora ─────────────────────────────────────────────────────
  if (n.includes("prontuário") || n.includes("prontuario"))
    return svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M12 11v6" /><path d="M9 14h6" /></>);
  // "Serviços" (grupo) e cada serviço cadastrado (CAEE, APAE, Ambulatório...):
  // prédio de atendimento com cruz, igual para todos os serviços.
  if (n.includes("serviços") || n.includes("servicos") || n.includes("caee") || n.includes("apae") || n.includes("ambulatório") || n.includes("ambulatorio") || n.includes("centro de especialidades"))
    return svg(<><path d="M4 21V8l8-5 8 5v13" /><path d="M9 21v-5h6v5" /><path d="M12 8v4" /><path d="M10 10h4" /></>);

  // ── Câmara Técnica: Farmácia Judicial ────────────────────────────────────
  if (n.includes("estoque"))
    return svg(<><path d="m7.5 4.27 9 5.15" /><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" /><path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" /></>);
  if (n.includes("dispensa"))
    return svg(<><path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z" /><path d="m8.5 8.5 7 7" /></>);
  if (n.includes("relatório") || n.includes("relatorio"))
    return svg(<><path d="M3 3v18h18" /><path d="m19 9-5 5-4-4-3 3" /></>);

  // ── Câmara Técnica: Processos ────────────────────────────────────────────
  if (n.includes("bloqueio") || n.includes("bloquear"))
    return svg(<><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>);
  if (n.includes("rota"))
    return svg(<><circle cx="6" cy="19" r="3" /><circle cx="18" cy="5" r="3" /><path d="M9 19h6a4 4 0 0 0 0-8H9a4 4 0 0 1 0-8h3" /></>);
  if (n.includes("novo processo") || n.includes("cadastrar") || n.includes("cadastro") || n.includes("novo"))
    return svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M12 12v6" /><path d="M9 15h6" /></>);

  // ── CCZ ──────────────────────────────────────────────────────────────────
  // Zoonoses: vírus (agente da doença) — distinto do triângulo das denúncias.
  if (n.includes("zoonoses"))
    return svg(<><circle cx="12" cy="12" r="4" /><path d="M12 2v3" /><path d="M12 19v3" /><path d="M2 12h3" /><path d="M19 12h3" /><path d="m4.9 4.9 2.1 2.1" /><path d="m17 17 2.1 2.1" /><path d="m19.1 4.9-2.1 2.1" /><path d="m7 17-2.1 2.1" /></>);
  // Denúncias (e seus subtipos): triângulo de alerta.
  if (n.includes("denúncia") || n.includes("denuncia") || n.includes("agressivo") || n.includes("doente"))
    return svg(<><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><path d="M12 9v4" /><path d="M12 17h.01" /></>);
  if (n.includes("esporotricose") || n.includes("leishmaniose") || n.includes("ficha grs") || n.includes("fiscalização") || n.includes("fiscalizacao"))
    return svg(<><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M9 3v2h6V3" /><path d="M8 11h8" /><path d="M8 15h5" /></>);
  if (n.includes("animal") || n.includes("animais"))
    return svg(<><circle cx="11" cy="4" r="2" /><circle cx="18" cy="8" r="2" /><circle cx="20" cy="16" r="2" /><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z" /></>);
  if (n.includes("tutor"))
    return svg(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /></>);
  if (n.includes("agenda") || n.includes("calendário") || n.includes("calendario"))
    return svg(<><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4" /><path d="M8 2v4" /><path d="M3 10h18" /></>);
  if (n.includes("termos"))
    return svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="m9 16 2 2 4-4" /></>);
  if (n.includes("procedimento"))
    return svg(<><path d="M14.5 2 9 7.5l-7 7a2.12 2.12 0 0 0 3 3l7-7L17.5 5" /><path d="m14 7 3 3" /></>);

  // ── Gerenciamento ────────────────────────────────────────────────────────
  if (n.includes("paciente") || n.includes("pessoa") || n.includes("usuário") || n.includes("usuario"))
    return svg(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /></>);
  if (n.includes("médico") || n.includes("medico"))
    return svg(<><path d="M8 2v4" /><path d="M16 2v4" /><path d="M12 11v6" /><path d="M9 14h6" /><rect x="3" y="4" width="18" height="18" rx="2" /></>);
  if (n.includes("ubs") || n.includes("unidade"))
    return svg(<><path d="M3 9.5 12 3l9 6.5" /><path d="M5 10v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V10" /><path d="M12 13v4" /><path d="M10 15h4" /></>);
  if (n.includes("exames e procedimentos"))
    return svg(<><path d="M9 3h6" /><path d="M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3" /><path d="M7 15h10" /></>);
  if (n.includes("medicamento"))
    return svg(<><path d="M8 2h8" /><path d="M10 2v4l-3 6v8a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-8l-3-6V2" /><path d="M7 16h10" /></>);
  if (n.includes("serviços e especialidades") || n.includes("servicos e especialidades") || n.includes("especialidades e procedimentos"))
    return svg(<><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><path d="M17.5 14v7" /><path d="M14 17.5h7" /></>);
  if (n.includes("usuários") || n.includes("usuarios"))
    return svg(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M19 8v6" /><path d="M16 11h6" /></>);
  if (n.includes("relatórios gerais") || n.includes("relatorios gerais"))
    return svg(<><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M8 17V9" /><path d="M12 17v-4" /><path d="M16 17V7" /></>);

  // Sem ícone específico: quem chama decide (normalmente herda do grupo pai).
  return null;
}

// A Sidebar VOLTA a filtrar por perfil (revoga o comportamento anterior "não
// filtra mais por papel"): o menu é recortado conforme os vínculos de `/api/me`.
// Isso é camada de APRESENTAÇÃO — a barreira real de autorização continua no
// servidor (layout.js por módulo), que bloqueia o CONTEÚDO via
// <AcessoNegadoModulo/>. O filtro é FAIL-CLOSED: enquanto `/api/me` não
// respondeu (ou falhou), só os itens universais aparecem.

// ── FILTRO POR PERFIL (funções puras locais) ────────────────────────────────
// Reimplementadas inline porque Client Components NÃO importam @/lib/permissions
// (regra da DAL). Espelham a semântica das puras do servidor: GESTOR
// curto-circuita; admin = vínculo nível ADMIN; operador Junta = vínculo com
// servicoJunta. A decisão real continua no servidor.

// Recorta o array estático `menuSections` conforme o perfil `me` desembrulhado
// de /api/me ({ modulos:[...], permissoes:[...], acessos:[...] }).
// Com `me === null` (carregando/erro) o resultado é fail-closed: só itens
// universais (Início + Gerenciamento[Pacientes]).
//
// DECISÃO VEM DO SERVIDOR: `me.modulos` já traz só os módulos com vínculo
// ativo, coerente e com permissões. Aqui não se lê mais role/nível — a antiga
// liberação por `isGestor` foi removida (Gestão Geral não abre módulo por si).
function construirMenu(me) {
  const moduloEfetivo = (m) => (me?.modulos || []).find((x) => x.modulo === m) || null;
  const temModulo = (m) => !!moduloEfetivo(m);
  // Perfil ADMINISTRADOR dentro do módulo (para itens de gestão do módulo).
  const ehAdminMod = (m) => (moduloEfetivo(m)?.perfis || []).includes("ADMINISTRADOR");
  // Permissão efetiva "funcionalidade:permissao" no módulo.
  const temPermissao = (m, alvo) =>
    (moduloEfetivo(m)?.permissoes || []).includes(alvo);
  // Sub-serviços da Junta alcançados por ESTE usuário. A fonte é o CADASTRO
  // (`junta_servicos`): /api/me devolve `servicos:[{id,nome}]` já resolvidos a
  // partir do id gravado em user_acessos.servicos. Antes comparava-se o id
  // (string) com códigos fixos ("CAEE"), então serviço novo ou renomeado
  // sumia do menu do operador com escopo ESPECIFICOS.
  const subServicosJunta = Array.isArray(moduloEfetivo("JUNTA")?.servicos)
    ? moduloEfetivo("JUNTA").servicos
    : [];

  // Gestão Geral (módulo GESTAO) NÃO abre módulo operacional por si: os itens
  // de gerenciamento passam a exigir a permissão correspondente, e cada módulo
  // operacional aparece só se o usuário tiver vínculo com ele. Nada de curinga.
  const temGestaoGeral = temModulo("GESTAO");

  // switch FAIL-CLOSED: default retorna false. Todo sub-item/nestedItem que
  // deva aparecer PRECISA de visivelSe explícito.
  function subItemVisivel(sub) {
    switch (sub.visivelSe) {
      case "TODOS":
        return true;
      case "REGULACAO":
        return temModulo("REGULACAO");
      case "REGULACAO_ADMIN":
        // Catálogo da Regulação: permissão de editar procedimentos/médicos/UBS.
        return (
          temPermissao("REGULACAO", "procedimentos:editar") ||
          temPermissao("REGULACAO", "medicos:editar") ||
          temPermissao("REGULACAO", "ubs:editar")
        );
      case "PESSOAS_ACESSO":
        // Cadastro de Pessoas (Pacientes): permissão de gerenciar pacientes
        // (espelha requireAcessoPessoas / pessoas/layout.js).
        return (
          temPermissao("REGULACAO", "pessoas:gerenciar") ||
          temPermissao("GESTAO", "usuarios:gerenciar") ||
          ehAdminMod("REGULACAO") ||
          ehAdminMod("JUNTA")
        );
      case "TUTORES":
        // Gerenciamento → Tutores: permissão do CCZ (ou quem administra o
        // cadastro único nos módulos de pessoa). Estar no Gerenciamento não
        // concede nada.
        return (
          temPermissao("CCZ", "tutores:visualizar") ||
          temPermissao("CCZ", "animais:visualizar") ||
          temPermissao("GESTAO", "pessoas:visualizar") ||
          ehAdminMod("CCZ") ||
          temModulo("CCZ") ||
          temModulo("REGULACAO") ||
          temModulo("JUNTA") ||
          temModulo("FARMACIA") ||
          temModulo("PROCESSOS")
        );
      case "PACIENTE_GERAL":
        // Cadastro único (Paciente/Tutor) no Gerenciamento: GESTOR ∨ qualquer
        // vínculo com REGULACAO, JUNTA, FARMACIA ou PROCESSOS (o CCZ usa "Tutor"
        // separadamente). Espelha gerenciamento/pessoas|tutores/layout.js.
        return (
          temModulo("REGULACAO") ||
          temModulo("JUNTA") ||
          temModulo("FARMACIA") ||
          temModulo("PROCESSOS")
        );
      case "JUNTA":
        return temModulo("JUNTA");
      case "JUNTA_ADMIN":
        return (
          ehAdminMod("JUNTA") ||
          temPermissao("JUNTA", "servicos:editar") ||
          temPermissao("JUNTA", "agendas:editar")
        );
      case "GESTOR":
        // "Gestão Geral" no menu: exige o vínculo com o módulo GESTAO.
        return temGestaoGeral;
      case "FARMACIA":
        return temModulo("FARMACIA");
      case "CCZ":
        return temModulo("CCZ");
      case "PROCESSOS":
        return temModulo("PROCESSOS");
      case "CATALOGO_PROCESSOS":
        // Especialidades e Procedimentos: só para quem tem a permissão de
        // catálogo do módulo PROCESSOS. Ter Gerenciamento NÃO basta.
        return (
          temPermissao("PROCESSOS", "catalogo_especialidades:visualizar") ||
          temPermissao("PROCESSOS", "catalogo_procedimentos:visualizar")
        );
      case "JUNTA_SUBSERVICO":
        return (
          ehAdminMod("JUNTA") ||
          (moduloEfetivo("JUNTA")?.escopo === "TODOS" && temModulo("JUNTA")) ||
          subServicosJunta.some((s) => s.nome === sub.nomeServico)
        );
      default:
        return false; // fail-closed
    }
  }

  return menuSections
    .map((section) => {
      const items = section.items
        .map((item) => {
          // Itens de TOPO que NÃO são dropdown (sem subItems) são SEMPRE
          // mantidos — não passam pelo switch nem pela poda (ex.: "Início").
          if (!item.isDropdown) return item;

          // Camada 1 — sub-itens (leaf e nested) por visivelSe.
          let subItens = (item.subItems || []).filter((sub) => subItemVisivel(sub));

          // Camada 2 — recorte de nestedItems dos nested dropdowns sobreviventes.
          subItens = subItens.map((sub) => {
            if (!sub.isNestedDropdown) return sub;
            // Junta: os sub-itens são os SERVIÇOS DO CADASTRO (junta_servicos),
            // não uma lista fixa. Declaramos só o nome canônico dos quatro
            // serviços históricos (`nomeServico`) para preservar rótulo e
            // ordem; todo serviço do vínculo do usuário entra no menu — um
            // serviço novo aparece sem alteração de código e um renomeado
            // continua liberado (o vínculo guarda o id). `subTab` é o NOME (é o
            // que a página da Junta resolve) e `servicoId` vai no link.
            let nestedItens = sub.nestedItems || [];
            const ehGrupoDeServicosJunta = nestedItens.some(
              (n) => n.nomeServico !== undefined,
            );
            if (ehGrupoDeServicosJunta) {
              const doVinculo = subServicosJunta.filter((s) => s?.nome);
              const servicoPorNome = new Map(doVinculo.map((s) => [s.nome, s]));
              const declarados = nestedItens.map((n) => {
                const servico = servicoPorNome.get(n.nomeServico);
                return {
                  ...n,
                  name: n.nomeServico,
                  subTab: n.nomeServico,
                  servicoId: servico ? String(servico.id) : null,
                };
              });
              const jaNoMenu = new Set(declarados.map((n) => n.name));
              const extras = doVinculo
                .filter((s) => !jaNoMenu.has(s.nome))
                .map((s) => ({
                  name: s.nome,
                  subTab: s.nome,
                  servicoId: String(s.id),
                  visivelSe: "JUNTA_SUBSERVICO",
                  nomeServico: s.nome,
                }));
              nestedItens = [...declarados, ...extras];
            }
            // Em qualquer nested dropdown: nestedItems SEM `visivelSe` herdam a
            // visibilidade do pai (mantidos); os que TÊM `visivelSe` são
            // recortados por subItemVisivel (fail-closed). Assim "Pacientes"
            // (PESSOAS_ACESSO) na Farmácia Judicial segue a regra de pessoas,
            // enquanto Novo Processo/Medicamentos/etc. (sem visivelSe) ficam
            // visíveis a todo FARMACIA; e o grupo "Serviços" da Junta continua
            // recortado por JUNTA_SUBSERVICO.
            const nested = nestedItens.filter(
              (n) => n.visivelSe == null || subItemVisivel(n),
            );
            return { ...sub, nestedItems: nested };
          });

          // Camada 3.1 — nested dropdown que ficou com zero nestedItems é podado.
          subItens = subItens.filter(
            (sub) => !sub.isNestedDropdown || (sub.nestedItems || []).length > 0,
          );

          // Camada 3.2 — gate de módulo (AND) e poda de dropdown sem sub-itens.
          const moduloOk =
            item.moduloRequerido == null || temModulo(item.moduloRequerido);
          if (!moduloOk || subItens.length === 0) return null;

          return { ...item, subItems: subItens };
        })
        .filter(Boolean);

      return { ...section, items };
    })
    // Camada 3.3 — section sem nenhum item visível é omitida.
    .filter((section) => section.items.length > 0);
}

function MenuContent({ isOpen, onClose, onCompactChange }) {
  const [carregando, setCarregando] = useState(true);
  const [me, setMe] = useState(null);

  // Busca única de /api/me na montagem (fail-closed: só itens universais até
  // responder). Desembrulho OBRIGATÓRIO via json.user.
  useEffect(() => {
    let isMounted = true;
    async function carregarMe() {
      try {
        const res = await fetch("/api/me");
        if (!res.ok) throw new Error("me indisponível");
        const json = await res.json();
        if (isMounted) {
          setMe(json.user ?? null);
          setCarregando(false);
        }
      } catch (err) {
        console.error("Sidebar: falha ao carregar /api/me:", err);
        if (isMounted) {
          setMe(null);
          setCarregando(false);
        }
      }
    }
    carregarMe();
    return () => {
      isMounted = false;
    };
  }, []);

  // Menu recortado por perfil, memoizado. Durante carregamento (ou erro),
  // usa-se construirMenu(null), que por construção resulta em
  // Início + Gerenciamento[Pacientes].
  const menuComPerfil = useMemo(() => construirMenu(me), [me]);
  const menuAtual = carregando ? construirMenu(null) : menuComPerfil;

  return (
    <MenuRender
      menuSections={menuAtual}
      isOpen={isOpen}
      onClose={onClose}
      onCompactChange={onCompactChange}
    />
  );
}

// Chave do sessionStorage com os grupos abertos.
const CHAVE_GRUPOS = "integra:sidebar:grupos-abertos";

function lerEstadoSalvo() {
  if (typeof window === "undefined") return {};
  try {
    const bruto = window.sessionStorage.getItem(CHAVE_GRUPOS);
    const dados = bruto ? JSON.parse(bruto) : {};
    return dados && typeof dados === "object" ? dados : {};
  } catch {
    return {};
  }
}

// Grava o estado de expansão. Silencioso: storage indisponível não pode
// quebrar a navegação.
function salvarEstado(estado) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(CHAVE_GRUPOS, JSON.stringify(estado));
  } catch {
    /* modo privado / quota: a Sidebar funciona sem persistir */
  }
}

function MenuRender({ menuSections, isOpen, onClose, onCompactChange }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();

  const currentTab = searchParams.get("tab") || "DASHBOARD";
  const currentSubTab = searchParams.get("subTab") || "";

  const [compact, setCompact] = useState(false);

  // O modo compacto muda a largura da Sidebar: Header e conteúdo precisam
  // acompanhar, senão o Header fica preso a 300px e invade a página.
  useEffect(() => {
    if (onCompactChange) onCompactChange(compact);
  }, [compact, onCompactChange]);
  // Estado de expansão PERSISTIDO: a Sidebar desmonta ao trocar de rota entre
  // árvores diferentes (ex.: /regulacao → /gerenciamento/*), e um estado local
  // voltaria ao inicial. Guardado por aba (sessionStorage) ele sobrevive à
  // navegação e ao F5, e continua sendo só do usuário: nada aqui depende da
  // rota ativa.
  const [openGroup, setOpenGroup] = useState(() => lerEstadoSalvo());
  // Grupos FECHADOS manualmente pelo usuário. Mantido para compatibilidade do
  // toggle (o estado autoritativo é `openGroup`): a rota ativa NÃO reabre nem
  // fecha grupo nenhum.
  const [gruposFechados, setGruposFechados] = useState({});
  const [openNested, setOpenNested] = useState({});
  const [searchTerm, setSearchTerm] = useState("");

  // Tooltip para modo compacto
  const [tooltip, setTooltip] = useState({ visible: false, text: "", x: 0, y: 0 });

  function showTooltip(e, text) {
    if (!compact) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setTooltip({
      visible: true,
      text,
      x: rect.right + 9,
      y: Math.min(rect.top, window.innerHeight - 44),
    });
  }

  function hideTooltip() {
    setTooltip((t) => ({ ...t, visible: false }));
  }

  // Monta a URL da primeira aba (padrão) de um módulo, para "resetar" a posição
  // ao reabrir o módulo em vez de ficar na última aba acessada.
  const urlAbaInicial = (item) => {
    // Se o path já tiver uma query string com tab, usa ela diretamente
    if (item.path.includes('?tab=')) return item.path;
    
    // Tenta achar um item com tab "DASHBOARD"
    const dashboardItem = item.subItems?.find(sub => sub.tab === "DASHBOARD");
    if (dashboardItem) {
      if (dashboardItem.path) return dashboardItem.path;
      return `${item.path}?tab=DASHBOARD`;
    }
    
    const primeiro = item.subItems?.[0];
    if (!primeiro) return item.path;
    // Link já pronto (ex.: Gerenciamento usa path próprio por item).
    if (primeiro.path) return primeiro.path;
    // Caso padrão: path do módulo + tab do primeiro sub-item.
    return `${item.path}?tab=${primeiro.tab}`;
  };

  // ☝ ESTADO DE EXPANSÃO = AÇÃO DO USUÁRIO, E SÓ ELA.
  // Antes, um grupo também abria sozinho quando a rota atual pertencia a ele
  // (a antiga função que comparava a rota com o grupo). Isso fazia um item do
  // Gerenciamento — como
  // "Exames e Procedimentos" (/gerenciamento/exames-procedimentos) — abrir o módulo Regulação
  // de Exames, e o mesmo acontecia com Tutores→CCZ, Serviços e Especialidades
  // →Junta, Especialidades e Procedimentos→Câmara Técnica.
  // A rota ativa agora serve EXCLUSIVAMENTE para destacar o item: ela não
  // abre, não fecha e não altera o estado dos grupos.
  //
  // Abrir e recolher acontecem em toggleGroup/toggleNested. O estado vive em
  // openGroup / openNested e sobrevive à navegação: o componente não é
  // remontado entre páginas, então os grupos abertos continuam abertos.
  const estaAberto = (item) =>
    Boolean(searchTerm) || Boolean(openGroup[item.path]);

  // Persiste sempre que o usuário abre/fecha um grupo.
  useEffect(() => {
    salvarEstado(openGroup);
  }, [openGroup]);

  const toggleGroup = (item) => {
    const path = item.path;
    const vaiAbrir = !estaAberto(item);
    setOpenGroup((prev) => ({ ...prev, [path]: vaiAbrir }));
    setGruposFechados((prev) => ({ ...prev, [path]: !vaiAbrir }));
    
    // Se estiver FECHANDO o grupo, fechar todos os submenus nested dentro dele
    if (!vaiAbrir) {
      const nestedTabsToClose = item.subItems
        ?.filter(sub => sub.isNestedDropdown)
        .map(sub => sub.tab) || [];
      
      if (nestedTabsToClose.length > 0) {
        setOpenNested((prev) => {
          const newState = { ...prev };
          nestedTabsToClose.forEach(tabKey => {
            newState[tabKey] = false;
          });
          return newState;
        });
      }
    }
    
    // Ao abrir o módulo, navega para a aba inicial (zera a posição anterior).
    // Exceção: se o primeiro item for um subgrupo (nestedDropdown), não navega —
    // apenas expande o menu (ex.: Câmara Técnica só mostra conteúdo ao clicar
    // em Farmácia Judicial).
    if (vaiAbrir) {
      const primeiroItem = item.subItems?.[0];
      const ehNestedDropdown = primeiroItem?.isNestedDropdown;
      
      // Se o primeiro item não for nestedDropdown, navega
      if (!ehNestedDropdown) {
        router.push(urlAbaInicial(item));
        // Fechar sidebar em mobile após navegação
        if (onClose && window.innerWidth <= 768) {
          onClose();
        }
      }
    }
  };

  const toggleNested = (sub, itemPath) => {
    const tabKey = sub.tab;
    const vaiAbrir = !openNested[tabKey];
    setOpenNested((prev) => ({ ...prev, [tabKey]: !prev[tabKey] }));
    // Ao abrir o subgrupo, navega para o primeiro item dele (zera a posição) —
    // mas só quando a rota atual NÃO pertence a ele. Expandir o menu é uma
    // ação de navegação do menu; se o usuário já está em uma das páginas do
    // grupo (ex.: /camara-tecnica/processos, que é o "Novo Processo"), abrir o
    // menu não pode levá-lo para outra página.
    const baseAtual = sub.path || itemPath;
    const rotaPertenceAoGrupo =
      pathname === baseAtual || pathname.startsWith(`${baseAtual}/`);
    if (vaiAbrir && !rotaPertenceAoGrupo) {
      const base = sub.path || itemPath;
      
      // Se o path já tiver query string completa (ex: ?tab=X&subTab=Y), usa ela diretamente
      if (base.includes('?tab=') && base.includes('&subTab=')) {
        router.push(base);
      } else {
        // Ao abrir o subgrupo, prioriza a aba DASHBOARD como inicial (quando
        // existir entre os nestedItems); caso não exista, cai no primeiro item
        // da lista. Isso garante que a Farmácia Judicial abra no Dashboard mesmo
        // que outra aba (ex.: Novo Processo/Pacientes) esteja listada antes.
        const primeiro =
          sub.nestedItems?.find((n) => n.subTab === "DASHBOARD") ||
          sub.nestedItems?.[0];
        if (primeiro) {
          // Item com path próprio (ex.: Esporotricose → /ccz?tab=ESPOROTRICOSE)
          // navega direto para o destino, sem subTab.
          if (primeiro.path) {
            router.push(primeiro.path);
          } else {
            router.push(`${base}?tab=${sub.tab}&subTab=${primeiro.subTab}`);
          }
        }
      }
      // Fechar sidebar em mobile após navegação
      if (onClose && window.innerWidth <= 768) {
        onClose();
      }
    }
  };

  // Handler para fechar sidebar em mobile ao clicar em qualquer link
  const handleLinkClick = () => {
    if (onClose && window.innerWidth <= 768) {
      onClose();
    }
  };

  return (
    <aside className={`${styles.sidebar} ${compact ? styles.sidebarCompact : ""} ${isOpen ? styles.sidebarOpen : ""}`}
      aria-label="Menu lateral">

      {/* Tooltip (compact mode) */}
      {tooltip.visible && (
        <div className={styles.tooltip} style={{ left: tooltip.x, top: tooltip.y }} aria-hidden="true">
          {tooltip.text}
        </div>
      )}

      {/* HEADER DA SIDEBAR */}
      <div className={styles.sidebarHeader}>
        <div className={styles.brandLogo}>
          <Image
            src="/img/logos-integra/logointegraCompleto.png"
            alt="IntegraSaúde"
            width={214}
            height={40}
            quality={100}
            className={styles.brandImage}
            priority
          />
          <Image
            src="/img/logos-integra/logoM.png"
            alt="IntegraSaúde"
            width={40}
            height={40}
            quality={100}
            className={styles.monogramImage}
            priority
          />
        </div>
      </div>

      {/* LISTA NAVEGÁVEL */}
      <nav className={styles.menuContentList} aria-label="Navegação principal"
        onScroll={hideTooltip}>
        {menuSections.map((section, sIdx) => {
          const filteredItems = section.items
            // O recorte por perfil já foi aplicado por construirMenu; aqui só
            // filtramos pelo termo de busca.
            .filter((item) => {
              if (!searchTerm) return true;
              const matchMain = item.name
                .toLowerCase()
                .includes(searchTerm.toLowerCase());
              const matchSub = item.subItems?.some(
                (sub) =>
                  sub.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                  sub.nestedItems?.some((nested) =>
                    nested.name.toLowerCase().includes(searchTerm.toLowerCase()),
                  ),
              );
              return matchMain || matchSub;
            });

          if (filteredItems.length === 0) return null;

          return (
            <div key={sIdx} className={styles.sectionGroup}>
              {filteredItems.map((item) => {
                const isDropdownOpen = estaAberto(item);

                if (item.isDropdown) {
                  // Sub-itens já recortados por perfil em construirMenu.
                  const subItemsVisiveis = item.subItems || [];
                  if (subItemsVisiveis.length === 0) return null;

                  const subMenuListId = `submenu-${item.path}`;

                  return (
                    <div key={item.path}>
                      <button
                        type="button"
                        className={styles.menuItemBtn}
                        data-state={isDropdownOpen ? "open" : "closed"}
                        onClick={() => toggleGroup(item)}
                        title={item.name}
                        aria-expanded={isDropdownOpen}
                        aria-controls={subMenuListId}
                        onMouseEnter={(e) => showTooltip(e, item.name)}
                        onMouseLeave={hideTooltip}
                        onFocus={(e) => showTooltip(e, item.name)}
                        onBlur={hideTooltip}
                      >
                        <span className={styles.itemIcon}>{item.icon}</span>
                        <span className={styles.itemLabel}>{item.name}</span>
                        <svg
                          className={`${styles.arrowIcon} ${isDropdownOpen ? styles.arrowOpen : ""}`}
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="9 18 15 12 9 6" />
                        </svg>
                      </button>

                      {isDropdownOpen && (
                        <ul id={subMenuListId} className={styles.subMenuList}>
                          {subItemsVisiveis.map((sub, subIndex) => {
                            // Renderiza separador
                            if (sub.isSeparator) {
                              return (
                                <li key={`separator-${subIndex}`} className={styles.menuSeparator}>
                                  <hr />
                                </li>
                              );
                            }

                            if (sub.isNestedDropdown) {
                              const isNestedOpen =
                                Boolean(openNested[sub.tab]) ||
                                Boolean(searchTerm);

                              const nestedListId = `nested-${sub.tab}`;

                              return (
                                <li key={`${sub.tab}-${subIndex}`}>
                                  <button
                                    type="button"
                                    className={`${styles.nestedBtn} ${isNestedOpen ? styles.nestedBtnOpen : ""}`}
                                    onClick={() => toggleNested(sub, item.path)}
                                    aria-expanded={isNestedOpen}
                                    aria-controls={nestedListId}
                                  >
                                    <span className={styles.subItemContent}>
                                      <span className={styles.subItemIcon}>
                                        {subIcon(sub.name)}
                                      </span>
                                      {sub.name}
                                    </span>
                                    <svg
                                      className={`${styles.arrowIcon} ${isNestedOpen ? styles.arrowOpen : ""}`}
                                      width="12"
                                      height="12"
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    >
                                      <polyline points="9 18 15 12 9 6" />
                                    </svg>
                                  </button>

                                  {isNestedOpen && (
                                    <ul id={nestedListId} className={styles.nestedMenuList}>
                                      {sub.nestedItems.map((nested, nestedIndex) => {
                                        // Renderiza separador para nestedItems
                                        if (nested.isSeparator) {
                                          return (
                                            <li key={`nested-separator-${nestedIndex}`} className={styles.menuSeparator}>
                                              <hr />
                                            </li>
                                          );
                                        }

                                        // ── TERCEIRO NÍVEL (categoria dentro de
                                        // um submenu: Processos Judiciais ›
                                        // Procedimentos Cirúrgicos). Mesma
                                        // mecânica de expansão manual e
                                        // independente dos outros níveis.
                                        if (nested.isNestedDropdown) {
                                          const terceiroKey = nested.tab || `t3-${nestedIndex}`;
                                          const terceiroAberto =
                                            Boolean(openNested[terceiroKey]) ||
                                            Boolean(searchTerm);
                                          const terceiroListId = `nivel3-${terceiroKey}`;
                                          const filhos = nested.nestedItems || [];

                                          // Ativo = a rota atual corresponde EXATAMENTE a
                                          // este subitem. A comparação com a aba só entra
                                          // quando o link declara `tab=`/`subTab=` na própria
                                          // URL; sem query, o caminho é comparado sozinho —
                                          // antes, um link sem `?tab=` caía no tab padrão
                                          // "DASHBOARD" e fazia dois subitens aparecerem
                                          // selecionados ao mesmo tempo.
                                          const caminhoAtivo = (filho) => {
                                            if (!filho.path) return false;
                                            const [base, query] = String(filho.path).split("?");
                                            if (pathname !== base) return false;
                                            const params = new URLSearchParams(query || "");
                                            const tabAlvo = params.get("tab");
                                            const subTabAlvo = params.get("subTab");
                                            // O link que aponta para a própria raiz do módulo
                                            // (Novo Processo) só fica ativo nela; os demais
                                            // valem por correspondência EXATA de caminho.
                                            // `nested` é o grupo do submenu; a raiz do
                                            // módulo é o próprio `nested.path`.
                                            const raizDoModulo = base === nested.path;
                                            if (raizDoModulo && pathname !== nested.path) return false;
                                            if (tabAlvo && currentTab !== tabAlvo) return false;
                                            if (subTabAlvo && currentSubTab !== subTabAlvo) return false;
                                            return true;
                                          };
                                          const temFilhoAtivo = filhos.some(caminhoAtivo);

                                          return (
                                            <li key={terceiroKey}>
                                              <button
                                                type="button"
                                                className={`${styles.nivel3Btn} ${
                                                  terceiroAberto || temFilhoAtivo
                                                    ? styles.nestedBtnOpen
                                                    : ""
                                                }`}
                                                onClick={() =>
                                                  setOpenNested((prev) => ({
                                                    ...prev,
                                                    [terceiroKey]: !prev[terceiroKey],
                                                  }))
                                                }
                                                aria-expanded={terceiroAberto}
                                                aria-controls={terceiroListId}
                                              >
                                                <span className={styles.subItemContent}>
                                                  <span className={styles.subItemIcon}>
                                                    {subIcon(nested.name) || subIcon(sub.name)}
                                                  </span>
                                                  {nested.name}
                                                </span>
                                                <svg
                                                  className={`${styles.arrowIcon} ${
                                                    terceiroAberto ? styles.arrowOpen : ""
                                                  }`}
                                                  width="11"
                                                  height="11"
                                                  viewBox="0 0 24 24"
                                                  fill="none"
                                                  stroke="currentColor"
                                                  strokeWidth="2"
                                                  strokeLinecap="round"
                                                  strokeLinejoin="round"
                                                >
                                                  <polyline points="9 18 15 12 9 6" />
                                                </svg>
                                              </button>

                                              {terceiroAberto && (
                                                <ul id={terceiroListId} className={styles.nivel3List}>
                                                  {filhos.map((filho, filhoIndex) => {
                                                    if (filho.isSeparator) {
                                                      return (
                                                        <li
                                                          key={`nivel3-sep-${filhoIndex}`}
                                                          className={styles.menuSeparator}
                                                        >
                                                          <hr />
                                                        </li>
                                                      );
                                                    }
                                                    return (
                                                      <li key={filho.tab || filho.path || `n3-${filhoIndex}`}>
                                                        <Link
                                                          href={filho.path}
                                                          className={`${styles.subMenuItemLink} ${
                                                            caminhoAtivo(filho) ? styles.activeLink : ""
                                                          }`}
                                                          onClick={handleLinkClick}
                                                        >
                                                          <span className={styles.subItemContent}>
                                                            <span className={styles.subItemIcon}>
                                                              {subIcon(filho.name) || subIcon(nested.name) || subIcon(sub.name)}
                                                            </span>
                                                            {filho.name}
                                                          </span>
                                                        </Link>
                                                      </li>
                                                    );
                                                  })}
                                                </ul>
                                              )}
                                            </li>
                                          );
                                        }

                                        // Se tiver path próprio (ex: Cadastrar Paciente), usa ele
                                        let nestedLink;
                                        if (nested.path) {
                                          nestedLink = nested.path;
                                        } else {
                                          const basePath = sub.path || item.path;
                                          // Serviço da Junta: o vínculo é por ID, então o
                                          // link leva `servicoId` ao lado do `subTab`
                                          // (nome canônico) — a página usa o id quando
                                          // presente e valida o serviço no servidor.
                                          const queryServico = nested.servicoId
                                            ? `&servicoId=${encodeURIComponent(nested.servicoId)}`
                                            : "";
                                          if (basePath.includes('?')) {
                                            nestedLink = `${basePath}&subTab=${nested.subTab}${queryServico}`;
                                          } else {
                                            nestedLink = `${basePath}?tab=${sub.tab}&subTab=${nested.subTab}${queryServico}`;
                                          }
                                        }
                                        // Para nestedItems com path próprio, separa o
                                        // path base da query (ex.: /ccz?tab=ESPOROTRICOSE)
                                        // e compara tab/subTab contra a URL atual. O tab
                                        // é sempre exato (o destino sem tab cai no default
                                        // "DASHBOARD"), evitando destaque cruzado entre
                                        // abas. Já o subTab só é comparado quando o path
                                        // do destino o especifica: quando ausente (caso do
                                        // Esporotricose, cujo path não traz subTab), o item
                                        // destaca em QUALQUER sub-aba daquele tab — assim
                                        // editar um caso (subTab=CADASTRAR) mantém o
                                        // destaque, como fazia o leaf anterior.
                                        const [nestedBasePath, nestedQuery] = (nested.path || "").split("?");
                                        const nestedQueryParams = new URLSearchParams(nestedQuery || "");
                                        const nestedQueryTab = nestedQueryParams.get("tab");
                                        const nestedQuerySubTab = nestedQueryParams.get("subTab");
                                        // Só compara a aba quando o próprio link a declara:
                                        // sem `?tab=`, um subitem sem aba (ex.: Novo Processo,
                                        // cujo caminho é a raiz do grupo) caía no tab padrão
                                        // "DASHBOARD" e ficava ativo junto com o Dashboard.
                                        // Ativo = caminho EXATO; `startsWith` só entra para
                                        // rotas internas quando o link é uma categoria (tem
                                        // filhos). "Novo Processo" é a raiz do grupo, então
                                        // com prefixo ele também casava com Dashboard e
                                        // Bloqueio e dois subitens ficavam destacados.
                                        const temFilhos = Boolean(nested.nestedItems?.length);
                                        // Quando o próprio grupo tem um filho na raiz
                                        // ("Novo Processo" em /processos), o prefixo não
                                        // serve: Dashboard e Bloqueio também começam por
                                        // /processos. Nesse caso vale a igualdade exata.
                                        const raizTemFilho = Boolean(
                                          nested.nestedItems?.some(
                                            (f) => f.path && String(f.path).split("?")[0] === nestedBasePath,
                                          ),
                                        );
                                        const caminhoCasa =
                                          temFilhos && !raizTemFilho
                                            ? pathname === nestedBasePath ||
                                              pathname.startsWith(`${nestedBasePath}/`)
                                            : pathname === nestedBasePath;
                                        const isNestedActive = nested.path
                                          ? caminhoCasa &&
                                            (!nestedQueryTab || currentTab === nestedQueryTab) &&
                                            (!nestedQuerySubTab || currentSubTab === nestedQuerySubTab)
                                          : pathname === (sub.path || item.path) &&
                                            currentTab === sub.tab &&
                                            currentSubTab === nested.subTab;

                                        return (
                                          <li key={nested.subTab || `nested-${nestedIndex}`}>
                                            <Link
                                              href={nestedLink}
                                              className={`${styles.subMenuItemLink} ${
                                                isNestedActive
                                                  ? styles.activeLink
                                                  : ""
                                              }`}
                                              onClick={handleLinkClick}
                                            >
                                              <span className={styles.subItemContent}>
                                                <span className={styles.subItemIcon}>{subIcon(nested.name)}</span>
                                                {nested.name}
                                              </span>
                                            </Link>
                                          </li>
                                        );
                                      })}
                                    </ul>
                                  )}
                                </li>
                              );
                            }

                            let subLink;
                            if (sub.path) {
                              subLink = sub.path;
                            } else if (item.path.includes('?')) {
                              subLink = `${item.path}&tab=${sub.tab}`;
                            } else {
                              subLink = `${item.path}?tab=${sub.tab}`;
                            }
                            // Separa o path base da query (ex: /x?subTab=MEDICOS)
                            const [subBasePath, subQuery] = (sub.path || "").split("?");
                            const subQuerySubTab = new URLSearchParams(subQuery || "").get("subTab");
                            const isSubActive = sub.path
                              ? pathname === subBasePath &&
                                (!subQuerySubTab || currentSubTab === subQuerySubTab)
                              : pathname === item.path && currentTab === sub.tab;

                            return (
                              <li key={`${sub.tab || sub.name}-${subIndex}`}>
                                <Link
                                  href={subLink}
                                  className={`${styles.subMenuItemLink} ${
                                    isSubActive ? styles.activeLink : ""
                                  }`}
                                  onClick={handleLinkClick}
                                >
                                  <span className={styles.subItemContent}>
                                    <span className={styles.subItemIcon}>
                                      {subIcon(sub.name) || subIcon(item.name)}
                                    </span>
                                    {sub.name}
                                  </span>
                                </Link>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                }

                const isActive = pathname === item.path;

                return (
                  <div key={item.path}>
                    <Link
                      href={item.path}
                      className={`${styles.menuItemBtn} ${isActive ? styles.activeLink : ""}`}
                      title={item.name}
                      onClick={handleLinkClick}
                      onMouseEnter={(e) => showTooltip(e, item.name)}
                      onMouseLeave={hideTooltip}
                      onFocus={(e) => showTooltip(e, item.name)}
                      onBlur={hideTooltip}
                    >
                      <span className={styles.itemIcon}>{item.icon}</span>
                      <span className={styles.itemLabel}>{item.name}</span>
                    </Link>
                  </div>
                );
              })}
              {/* Recolhida, os módulos ficam lado a lado como ícones e a
                  hierarquia some: um traço entre seções devolve a separação. */}
              {compact && sIdx < menuSections.length - 1 && (
                <div className={styles.sectionSeparator} aria-hidden="true" />
              )}
            </div>
          );
        })}
      </nav>

      {/* BOTÃO COLLAPSE */}
      <div className={styles.collapseFooter}>
        <button
          type="button"
          className={styles.menuItemBtn}
          onClick={() => setCompact((v) => !v)}
          aria-label={compact ? "Expandir menu" : "Recolher menu"}
          title={compact ? "Expandir menu" : "Recolher menu"}
          onMouseEnter={(e) => showTooltip(e, compact ? "Expandir menu" : "Recolher menu")}
          onMouseLeave={hideTooltip}
          onFocus={(e) => showTooltip(e, compact ? "Expandir menu" : "Recolher menu")}
          onBlur={hideTooltip}
        >
          <span className={styles.itemIcon} aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="18" rx="1"/>
              <rect x="14" y="3" width="7" height="18" rx="1"/>
            </svg>
          </span>
          <span className={styles.itemLabel}>
            {compact ? "Expandir menu" : "Recolher menu"}
          </span>
        </button>
      </div>
    </aside>
  );
}

export default function Sidebar({ isOpen, onClose, onCompactChange }) {
  return (
    <Suspense fallback={null}>
      <MenuContent isOpen={isOpen} onClose={onClose} onCompactChange={onCompactChange} />
    </Suspense>
  );
}

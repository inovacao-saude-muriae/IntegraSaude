'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import {
  confirmarCadastroMfaAction,
  iniciarCadastroMfaAction,
} from '@/app/actions/mfa';
import styles from './ConfigurarMfa.module.css';

/**
 * CONFIGURAÇÃO DO SEGUNDO FATOR — primeira entrada administrativa.
 *
 * Enquanto esta etapa está pendente o sistema inteiro fica bloqueado (proxy
 * redireciona; guardas de operação respondem 403 MFA_PENDENTE). Por isso a
 * tela não tem Sidebar/Header, exatamente como /trocar-senha.
 *
 * O segredo aparece UMA vez: QR Code gerado no servidor, opção de digitação
 * manual e confirmação obrigatória de um código. Depois de confirmado, a tela
 * mostra os códigos de recuperação também uma única vez.
 */
export default function ConfigurarMfaPage() {
  const router = useRouter();
  const [etapa, setEtapa] = useState('inicio'); // inicio | cadastro | recuperacao
  const [cadastro, setCadastro] = useState(null);
  const [codigos, setCodigos] = useState([]);
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [copiado, setCopiado] = useState(false);

  const iniciar = async () => {
    setErro('');
    setCarregando(true);
    const res = await iniciarCadastroMfaAction();
    setCarregando(false);
    if (!res?.success) {
      setErro(res?.error || 'Não foi possível iniciar a configuração.');
      return;
    }
    setCadastro(res);
    setEtapa('cadastro');
  };

  const confirmar = async (e) => {
    e.preventDefault();
    setErro('');
    setCarregando(true);
    const dados = new FormData();
    dados.set('codigo', codigo);
    const res = await confirmarCadastroMfaAction(dados);
    setCarregando(false);
    if (!res?.success) {
      setErro(res?.error || 'Código inválido.');
      return;
    }
    setCodigos(res.codigosRecuperacao || []);
    setEtapa('recuperacao');
  };

  const copiarSegredo = async () => {
    try {
      await navigator.clipboard.writeText(cadastro?.segredo || '');
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      setErro('Não foi possível copiar. Selecione o texto manualmente.');
    }
  };

  const concluir = () => {
    router.replace('/');
    router.refresh();
  };

  return (
    <div className={styles.container}>
      <div className={styles.card}>
        <div className={styles.logoWrap}>
          <Image
            src="/img/logos-integra/logointegraCompleto.png"
            alt="IntegraSaúde"
            width={300}
            height={56}
            className={styles.logo}
            priority
          />
        </div>

        {etapa === 'inicio' && (
          <>
            <h1 className={styles.title}>Verificação em duas etapas</h1>
            <p className={styles.text}>
              A sua conta tem privilégios administrativos, por isso a entrada no
              sistema passa a exigir um código do aplicativo autenticador além da
              senha. É uma exigência de segurança: se a senha vazar, ela sozinha
              não abre o sistema.
            </p>
            <p className={styles.text}>
              Você vai precisar de um aplicativo autenticador no celular
              (Google Authenticator, Microsoft Authenticator, Authy ou similar).
            </p>

            {erro && <div className={styles.error} role="alert">{erro}</div>}

            <button
              type="button"
              onClick={iniciar}
              disabled={carregando}
              className={styles.submitBtn}
            >
              {carregando ? 'Preparando…' : 'Configurar agora'}
            </button>
          </>
        )}

        {etapa === 'cadastro' && cadastro && (
          <>
            <h1 className={styles.title}>Leia o QR Code</h1>
            <p className={styles.text}>
              Abra o aplicativo autenticador, escolha “Adicionar conta” e aponte a
              câmera para o código abaixo.
            </p>

            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={cadastro.qrDataUrl}
              alt="QR Code para configuração do aplicativo autenticador"
              className={styles.qr}
              width={240}
              height={240}
            />

            <p className={styles.emissor}>{cadastro.emissor}</p>

            <details className={styles.manual}>
              <summary>Não conseguiu ler o QR Code? Digite a chave</summary>
              <p className={styles.chaveLabel}>Chave de configuração</p>
              <code className={styles.chave}>{cadastro.segredo}</code>
              <button type="button" onClick={copiarSegredo} className={styles.linkBtn}>
                {copiado ? 'Copiado' : 'Copiar chave'}
              </button>
              <p className={styles.aviso}>
                Esta chave é pessoal e não deve ser compartilhada. Ela aparece
                apenas nesta tela.
              </p>
            </details>

            <form onSubmit={confirmar} className={styles.form} noValidate>
              {erro && <div className={styles.error} role="alert">{erro}</div>}
              <label htmlFor="codigo" className={styles.label}>
                Digite o código de 6 dígitos que o aplicativo mostra
              </label>
              <input
                id="codigo"
                name="codigo"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                required
                value={codigo}
                onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className={styles.input}
                autoComplete="one-time-code"
                autoFocus
              />
              <button type="submit" disabled={carregando} className={styles.submitBtn}>
                {carregando ? 'Confirmando…' : 'Confirmar e ativar'}
              </button>
            </form>
          </>
        )}

        {etapa === 'recuperacao' && (
          <>
            <h1 className={styles.title}>Guarde os códigos de recuperação</h1>
            <p className={styles.text}>
              Se você perder o celular, cada um destes códigos permite entrar uma
              única vez. Imprima ou guarde em local seguro — eles não serão
              mostrados de novo.
            </p>
            <ul className={styles.codigos}>
              {codigos.map((c) => (
                <li key={c}><code>{c}</code></li>
              ))}
            </ul>
            <p className={styles.aviso}>
              O sistema guarda apenas um resumo destes códigos: ninguém, nem o
              administrador, consegue lê-los depois.
            </p>
            <button type="button" onClick={concluir} className={styles.submitBtn}>
              Já guardei os códigos — continuar
            </button>
          </>
        )}
      </div>
    </div>
  );
}

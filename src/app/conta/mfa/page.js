'use client';

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import PasswordInput from '@/components/PasswordInput';
import {
  confirmarCadastroMfaAction,
  desativarMfaAction,
  iniciarCadastroMfaAction,
  situacaoMfaAction,
} from '@/app/actions/mfa';
import styles from './ContaMfa.module.css';

/**
 * SEGURANÇA DA CONTA — gestão do segundo fator pelo próprio usuário.
 *
 * - quem é obrigado a ter MFA vê o aviso e não consegue desligar;
 * - a chave secreta aparece uma única vez, no cadastro, e nunca é reexibida;
 * - desligar exige senha + código (confirmação de identidade).
 */
export default function ContaMfaPage() {
  const [situacao, setSituacao] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [etapa, setEtapa] = useState('resumo'); // resumo | cadastro | recuperacao
  const [cadastro, setCadastro] = useState(null);
  const [codigos, setCodigos] = useState([]);
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [copiado, setCopiado] = useState(false);

  // Busca a situação uma vez, na montagem, sem escrever estado de forma
  // síncrona no corpo do efeito (o `then` roda depois do ciclo).
  const carregar = useCallback(
    () =>
      situacaoMfaAction().then((res) => {
        if (res?.success) {
          setSituacao(res);
          setErro('');
        } else {
          setErro(res?.error || 'Não foi possível carregar a situação.');
        }
        setCarregando(false);
      }),
    [],
  );

  useEffect(() => {
    let ativo = true;
    situacaoMfaAction().then((res) => {
      if (!ativo) return;
      if (res?.success) setSituacao(res);
      else setErro(res?.error || 'Não foi possível carregar a situação.');
      setCarregando(false);
    });
    return () => {
      ativo = false;
    };
  }, []);

  const iniciar = async () => {
    setErro('');
    setOcupado(true);
    const res = await iniciarCadastroMfaAction();
    setOcupado(false);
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
    setOcupado(true);
    const dados = new FormData();
    dados.set('codigo', codigo);
    const res = await confirmarCadastroMfaAction(dados);
    setOcupado(false);
    if (!res?.success) {
      setErro(res?.error || 'Código inválido.');
      return;
    }
    setCodigos(res.codigosRecuperacao || []);
    setEtapa('recuperacao');
  };

  const desativar = async (e) => {
    e.preventDefault();
    setErro('');
    setAviso('');
    setOcupado(true);
    const dados = new FormData(e.target);
    const res = await desativarMfaAction(dados);
    setOcupado(false);
    if (!res?.success) {
      setErro(res?.error || 'Não foi possível desativar.');
      return;
    }
    setAviso('Verificação em duas etapas desativada.');
    setEtapa('resumo');
    carregar();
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

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div className={styles.logoWrap}>
          <Image
            src="/img/logos-integra/logointegraCompleto.png"
            alt="IntegraSaúde"
            width={260}
            height={48}
            className={styles.logo}
          />
        </div>

        <h1 className={styles.title}>Segurança da conta</h1>

        {erro && <div className={styles.error} role="alert">{erro}</div>}
        {aviso && <div className={styles.success} role="status">{aviso}</div>}

        {carregando && <p className={styles.text}>Carregando…</p>}

        {!carregando && situacao && etapa === 'resumo' && (
          <>
            <div className={styles.statusLinha}>
              <span className={styles.statusLabel}>Verificação em duas etapas</span>
              <span className={situacao.ativo ? styles.badgeAtivo : styles.badgeInativo}>
                {situacao.ativo ? 'Ativa' : 'Inativa'}
              </span>
            </div>

            {situacao.obrigatorio && (
              <p className={styles.aviso}>
                Esta conta tem privilégios administrativos: a verificação em duas
                etapas é obrigatória e só pode ser redefinida pelo terminal do
                servidor.
              </p>
            )}

            {situacao.ativo ? (
              <>
                <p className={styles.text}>
                  A entrada no sistema exige a sua senha e um código do aplicativo
                  autenticador. Ao entrar por um código de recuperação, aquele
                  código deixa de valer.
                </p>
                {!situacao.obrigatorio && (
                  <form onSubmit={desativar} className={styles.form} noValidate>
                    <p className={styles.subtitulo}>Desativar</p>
                    <p className={styles.text}>
                      Para desativar é preciso confirmar a sua identidade: senha
                      atual e um código válido.
                    </p>
                    <label htmlFor="senha" className={styles.label}>Senha atual</label>
                    <PasswordInput
                      id="senha"
                      name="senha"
                      required
                      className={styles.input}
                      autoComplete="current-password"
                    />
                    <label htmlFor="codigoDesativar" className={styles.label}>Código de 6 dígitos</label>
                    <input
                      id="codigoDesativar"
                      name="codigo"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      className={styles.input}
                      autoComplete="one-time-code"
                    />
                    <button type="submit" disabled={ocupado} className={styles.btnSecundario}>
                      {ocupado ? 'Desativando…' : 'Desativar verificação em duas etapas'}
                    </button>
                  </form>
                )}
              </>
            ) : (
              <>
                <p className={styles.text}>
                  Ainda não configurada. Ative para que a sua senha, sozinha, não
                  seja suficiente para entrar no sistema.
                </p>
                <button type="button" onClick={iniciar} disabled={ocupado} className={styles.btnPrincipal}>
                  {ocupado ? 'Preparando…' : 'Configurar verificação em duas etapas'}
                </button>
              </>
            )}
          </>
        )}

        {etapa === 'cadastro' && cadastro && (
          <>
            <h2 className={styles.subtitulo}>Leia o QR Code</h2>
            <p className={styles.text}>
              No aplicativo autenticador, escolha “Adicionar conta” e aponte a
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
              <code className={styles.chave}>{cadastro.segredo}</code>
              <button type="button" onClick={copiarSegredo} className={styles.linkBtn}>
                {copiado ? 'Copiado' : 'Copiar chave'}
              </button>
              <p className={styles.aviso}>
                A chave é pessoal e aparece apenas nesta tela. Não compartilhe.
              </p>
            </details>

            <form onSubmit={confirmar} className={styles.form} noValidate>
              <label htmlFor="codigo" className={styles.label}>
                Código de 6 dígitos que o aplicativo mostra
              </label>
              <input
                id="codigo"
                name="codigo"
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={codigo}
                onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
                className={styles.input}
                autoComplete="one-time-code"
                autoFocus
              />
              <button type="submit" disabled={ocupado} className={styles.btnPrincipal}>
                {ocupado ? 'Confirmando…' : 'Confirmar e ativar'}
              </button>
            </form>
          </>
        )}

        {etapa === 'recuperacao' && (
          <>
            <h2 className={styles.subtitulo}>Guarde os códigos de recuperação</h2>
            <p className={styles.text}>
              Cada código permite uma única entrada, caso você perca o celular.
              Eles não serão mostrados de novo.
            </p>
            <ul className={styles.codigos}>
              {codigos.map((c) => (
                <li key={c}><code>{c}</code></li>
              ))}
            </ul>
            <button
              type="button"
              className={styles.btnPrincipal}
              onClick={() => { setEtapa('resumo'); setCadastro(null); setCodigos([]); carregar(); }}
            >
              Já guardei os códigos — concluir
            </button>
          </>
        )}
      </div>
    </main>
  );
}

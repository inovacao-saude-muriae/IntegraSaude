'use client';

import { useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { loginAction } from '@/app/actions/auth';
import { confirmarMfaAction, cancelarDesafioMfaAction } from '@/app/actions/mfa';
import PasswordInput from '@/components/PasswordInput';
import styles from './LoginPage.module.css';

export default function LoginPage() {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(false);
  // Segunda etapa: a senha foi conferida e a conta tem MFA. A sessão ainda
  // não existe — só nasce depois de um código válido.
  const [etapaMfa, setEtapaMfa] = useState(false);
  const [usarRecuperacao, setUsarRecuperacao] = useState(false);

  // Destino PADRÃO de todo login: a página Início, para todos os perfis —
  // quem tem um módulo só e quem tem vários. Os módulos continuam acessíveis
  // pela Sidebar e pelos cartões do Início.
  //
  // Primeiro acesso: o servidor (proxy.js) intercepta a navegação e leva para
  // /trocar-senha antes de qualquer página operacional — o redirecionamento
  // não depende desta tela nem da página Início.
  const DESTINO_PADRAO = '/';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMsg('');
    setLoading(true);
    const formData = new FormData(e.target);
    const res = await loginAction(formData);
    if (res?.mfaDesafio) {
      setEtapaMfa(true);
      setLoading(false);
      return;
    }
    if (res?.success) {
      const cpf = formData.get('cpf')?.replace(/\D/g, '');
      if (typeof window !== 'undefined' && cpf) localStorage.setItem('user_cpf', cpf);
      router.refresh();
      // replace: o botão "voltar" não devolve o usuário ao formulário de login.
      router.replace(DESTINO_PADRAO);
    } else {
      setMsg(res?.error || 'CPF ou senha incorretos.');
      setLoading(false);
    }
  };

  // Segunda etapa: código do aplicativo autenticador ou código de recuperação.
  const handleMfa = async (e) => {
    e.preventDefault();
    setMsg('');
    setLoading(true);
    const formData = new FormData(e.target);
    const res = await confirmarMfaAction(formData);
    if (res?.success) {
      router.refresh();
      router.replace(DESTINO_PADRAO);
      return;
    }
    if (res?.expirado) {
      setEtapaMfa(false);
      setUsarRecuperacao(false);
    }
    setMsg(res?.error || 'Código inválido.');
    setLoading(false);
  };

  const cancelarDesafio = async () => {
    await cancelarDesafioMfaAction();
    setEtapaMfa(false);
    setUsarRecuperacao(false);
    setMsg('');
  };

  return (
    <div className={styles.page}>

      {/* ── PAINEL ESQUERDO ── */}
      <aside className={styles.panel} aria-label="Informações institucionais">
        <div className={styles.panelContent}>
          <p className={styles.institution}>
            <span className={styles.instDot}/>
            Secretaria Municipal de Saúde de Muriaé
          </p>

          <h1 className={styles.headline}>
            Setores diferentes.<br/>
            <span className={styles.mint}>Uma só plataforma.</span>
          </h1>

          <Image
            src="/img/logos-integra/imglogin.svg"
            alt=""
            width={854}
            height={546}
            aria-hidden="true"
            className={styles.illustration}
            unoptimized
          />
        </div>
      </aside>

      {/* ── ÁREA DE LOGIN (direita) ── */}
      <section className={styles.loginArea} aria-label="Área de login">
        <div className={styles.loginBox}>

          <div className={styles.logoWrap}>
            <Image
              src="/img/logos-integra/logointegraCompleto.png"
              alt="IntegraSaúde — Sistema modular integrado"
              width={380}
              height={70}
              className={styles.logo}
              priority
            />
          </div>

          <p className={styles.subtitle}>
            {etapaMfa ? 'Confirme o código do aplicativo autenticador' : 'Entre com suas credenciais'}
          </p>

          {etapaMfa ? (
            <form onSubmit={handleMfa} className={styles.form} noValidate>
              {msg && (
                <div className={styles.error} role="alert">{msg}</div>
              )}

              {usarRecuperacao ? (
                <div className={styles.field}>
                  <label htmlFor="recuperacao" className={styles.label}>Código de recuperação</label>
                  <div className={styles.inputWrap}>
                    <span className={styles.inputIcon} aria-hidden="true">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3"/>
                      </svg>
                    </span>
                    <input
                      id="recuperacao"
                      type="text"
                      name="recuperacao"
                      required
                      placeholder="XXXXX-XXXXX"
                      className={styles.input}
                      autoComplete="one-time-code"
                      autoFocus
                    />
                  </div>
                </div>
              ) : (
                <div className={styles.field}>
                  <label htmlFor="codigo" className={styles.label}>Código de 6 dígitos</label>
                  <div className={styles.inputWrap}>
                    <span className={styles.inputIcon} aria-hidden="true">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="5" y="2" width="14" height="20" rx="2"/>
                        <path d="M12 18h.01"/>
                      </svg>
                    </span>
                    <input
                      id="codigo"
                      type="text"
                      name="codigo"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={6}
                      required
                      placeholder="000000"
                      className={styles.input}
                      autoComplete="one-time-code"
                      autoFocus
                    />
                  </div>
                </div>
              )}

              <button type="submit" disabled={loading} className={styles.submitBtn}>
                {loading ? 'Verificando…' : 'Confirmar código'}
              </button>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, fontSize: 13 }}>
                <button
                  type="button"
                  onClick={() => { setUsarRecuperacao((v) => !v); setMsg(''); }}
                  style={{ background: 'none', border: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', padding: 0 }}
                >
                  {usarRecuperacao ? 'Usar código do aplicativo' : 'Usar código de recuperação'}
                </button>
                <button
                  type="button"
                  onClick={cancelarDesafio}
                  style={{ background: 'none', border: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', padding: 0 }}
                >
                  Voltar
                </button>
              </div>
            </form>
          ) : (
          <form onSubmit={handleSubmit} className={styles.form} noValidate>

            {msg && (
              <div className={styles.error} role="alert">{msg}</div>
            )}

            {/* CPF ou Usuário */}
            <div className={styles.field}>
              <label htmlFor="cpf" className={styles.label}>CPF ou Usuário</label>
              <div className={styles.inputWrap}>
                <span className={styles.inputIcon} aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                    <circle cx="12" cy="7" r="4"/>
                  </svg>
                </span>
                <input
                  id="cpf"
                  type="text"
                  name="cpf"
                  required
                  placeholder="Digite seu CPF ou usuário"
                  className={styles.input}
                  autoComplete="username"
                  autoFocus
                />
              </div>
            </div>

            {/* Senha */}
            <div className={styles.field}>
              <label htmlFor="senha" className={styles.label}>Senha</label>
              <div className={styles.inputWrap}>
                <span className={styles.inputIcon} aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                    <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                  </svg>
                </span>
                <PasswordInput
                  id="senha"
                  name="senha"
                  required
                  placeholder="Digite sua senha"
                  className={`${styles.input} ${styles.inputPwd}`}
                  wrapperClassName={styles.inputWrapPwd}
                  autoComplete="current-password"
                />
              </div>
            </div>

            <button type="submit" disabled={loading} className={styles.submitBtn}>
              {loading ? 'Entrando…' : (
                <>
                  Entrar
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 12h14M12 5l7 7-7 7"/>
                  </svg>
                </>
              )}
            </button>

          </form>
          )}
        </div>
      </section>

    </div>
  );
}

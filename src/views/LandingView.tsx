import React, { useState } from 'react';
import { ArrowDownRight, ArrowRight, Layers, Lock, RefreshCw, ShieldCheck, Target } from 'lucide-react';
import shotsImg from '../assets/images/hg_shots_1798236220020.jpg';
import { ScrollReveal } from '../components/Motion';

const REAL_KOMBUCHA_IMG = '/assets/aistudio/large_Kombucha_Kiwi_Cucumber_333f21a300_3dd6cc20.png';
const REAL_COLD_PRESSED_IMG = '/assets/aistudio/large_HGM_77978_32b77ff877_694b9078.jpg';

export function LandingView({
  onGoToLogin,
  needsBootstrap = false,
}: {
  onGoToLogin: () => void;
  needsBootstrap?: boolean;
}) {
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const markImgError = (key: string) => setImgErrors((prev) => ({ ...prev, [key]: true }));

  const categoryCards = [
    {
      id: 'cp',
      title: 'Cold Pressed',
      price: '€5,25',
      image: REAL_COLD_PRESSED_IMG,
      alt: 'Garrafas reais de Cold Pressed Honest Greens em ambiente exterior',
      description: 'Baixa vida útil exige saída rigorosa por ordem FEFO e acompanhamento turno a turno.',
      fallbackBg: 'from-[#E4EFE8] to-[#CBE0D3]',
    },
    {
      id: 'kb',
      title: 'Kombucha',
      price: '€4,45',
      image: REAL_KOMBUCHA_IMG,
      alt: 'Garrafa real de Kombucha Kiwi Cucumber Honest Greens sobre mesa de pedra',
      description: 'Fermentação viva com lotes escalonados entre compras diretas e transferências entre unidades.',
      fallbackBg: 'from-[#F5E9D8] to-[#E6D0B4]',
    },
    {
      id: 'sh',
      title: 'Shots',
      price: '€3,95',
      image: shotsImg,
      alt: 'Frascos compactos de shots Ginger e Spirulina',
      description: 'Alta rotatividade matinal com reposição ágil e controlo direto de excedentes.',
      fallbackBg: 'from-[#F8EED8] to-[#EDD59E]',
    },
  ];

  return (
    <div className="min-h-screen bg-[#F6F5F0] text-[#1A241E]">
      <header className="sticky top-0 z-40 border-b border-[#E2DFD5]/80 bg-[#F6F5F0]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-4 px-5 lg:px-10">
          <a
            href="#topo"
            className="font-display text-lg font-bold tracking-tight text-[#1E4D3B] whitespace-nowrap shrink-0"
          >
            Gestor de Sumos
          </a>

          <nav aria-label="Secções da página inicial" className="hidden items-center gap-7 md:flex">
            <a href="#categorias" className="text-sm font-medium text-[#5B665F] hover:text-[#1A241E]">
              Categorias
            </a>
            <a href="#metodo" className="text-sm font-medium text-[#5B665F] hover:text-[#1A241E]">
              Método
            </a>
            <a href="#seguranca" className="text-sm font-medium text-[#5B665F] hover:text-[#1A241E]">
              Multi-Loja
            </a>
          </nav>

          <button
            type="button"
            onClick={onGoToLogin}
            className="pressable inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-[#1E4D3B] px-4 text-xs font-semibold text-white hover:bg-[#163B2D] whitespace-nowrap"
          >
            <Lock className="h-3.5 w-3.5" />
            <span>{needsBootstrap ? 'Configurar Acesso' : 'Iniciar Sessão'}</span>
          </button>
        </div>
      </header>

      <main id="topo">
        <section className="mx-auto max-w-[1280px] px-5 pt-10 pb-14 lg:px-10 lg:pt-14 lg:pb-18">
          <div className="grid items-stretch gap-8 lg:grid-cols-[0.96fr_1.04fr] lg:gap-10">
            <div className="flex flex-col justify-center">
              <div className="animate-enter text-xs font-semibold uppercase tracking-[0.12em] text-[#1E4D3B]">
                Plataforma Multi-Unidade · Acesso Privado
              </div>

              <h1
                className="animate-enter mt-4 font-display font-bold leading-[1.08] tracking-[-0.03em] text-[#1A241E]"
                style={{ fontSize: 'clamp(2.1rem, 3.35vw, 3.05rem)', animationDelay: '60ms' }}
              >
                Cada lote fresco.
                <br />
                Cada unidade isolada.
              </h1>

              <p
                className="animate-enter mt-5 max-w-[54ch] text-base leading-relaxed text-[#5B665F] lg:text-[1.0625rem]"
                style={{ animationDelay: '120ms' }}
              >
                Gestão operacional independente de Cold Pressed, Kombucha e Shots com lotes FEFO,
                metas por turno, transferências rastreáveis entre lojas e dados completamente
                privados por unidade autenticada.
              </p>

              <div
                className="animate-enter mt-8 flex flex-wrap items-center gap-4"
                style={{ animationDelay: '180ms' }}
              >
                <button
                  type="button"
                  onClick={onGoToLogin}
                  className="pressable inline-flex h-12 items-center gap-2.5 rounded-lg bg-[#1E4D3B] px-6 text-sm font-semibold text-white hover:bg-[#163B2D] whitespace-nowrap"
                >
                  <span>{needsBootstrap ? 'Configurar primeira unidade' : 'Entrar na minha unidade'}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
                <a
                  href="#metodo"
                  className="pressable inline-flex h-12 items-center gap-1.5 px-2 text-sm font-semibold text-[#1A241E] underline decoration-[#C7DCD1] underline-offset-4 hover:text-[#1E4D3B] whitespace-nowrap"
                >
                  Ver como funciona
                  <ArrowDownRight className="h-4 w-4" />
                </a>
              </div>
            </div>

            <div
              className="animate-enter grid min-h-[280px] grid-cols-[1.28fr_0.72fr] gap-3 lg:min-h-[410px]"
              style={{ animationDelay: '100ms' }}
            >
              <div className="relative overflow-hidden rounded-2xl border border-[#E2DFD5] bg-[#EFECE4]">
                {imgErrors.heroColdPressed ? (
                  <div className="flex h-full w-full flex-col justify-end bg-gradient-to-br from-[#EAF2EE] to-[#C8DDD0] p-5">
                    <span className="font-display text-lg font-bold text-[#1E4D3B]">Cold Pressed</span>
                  </div>
                ) : (
                  <img
                    src={REAL_COLD_PRESSED_IMG}
                    alt="Fotografia real com garrafas de Cold Pressed"
                    onError={() => markImgError('heroColdPressed')}
                    className="animate-hero-img h-full w-full object-cover object-[74%_45%]"
                  />
                )}
              </div>

              <div className="relative overflow-hidden rounded-2xl border border-[#E2DFD5] bg-[#EFECE4]">
                {imgErrors.heroKombucha ? (
                  <div className="flex h-full w-full flex-col justify-end bg-gradient-to-br from-[#F5E9D8] to-[#E6D0B4] p-5">
                    <span className="font-display text-lg font-bold text-[#1A241E]">Kombucha</span>
                  </div>
                ) : (
                  <img
                    src={REAL_KOMBUCHA_IMG}
                    alt="Fotografia real da garrafa de Kombucha Kiwi Cucumber"
                    onError={() => markImgError('heroKombucha')}
                    className="animate-hero-img h-full w-full object-cover object-center"
                  />
                )}
              </div>
            </div>
          </div>
        </section>

        <section id="categorias" className="scroll-mt-20 border-t border-[#E2DFD5] bg-white py-16 lg:py-20">
          <div className="mx-auto max-w-[1280px] px-5 lg:px-10">
            <ScrollReveal>
              <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[#1E4D3B]">
                Categorias Controladas
              </div>
              <h2 className="mt-2 font-display text-3xl font-bold tracking-[-0.025em] text-[#1A241E]">
                Três famílias de referência, catálogo personalizável por loja.
              </h2>
            </ScrollReveal>

            <div className="mt-10 grid gap-6 md:grid-cols-3">
              {categoryCards.map((cat, idx) => (
                <ScrollReveal key={cat.id} delayMs={idx * 70}>
                  <article className="card-interactive group flex h-full flex-col overflow-hidden rounded-2xl border border-[#E2DFD5] bg-[#F6F5F0]/55">
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#EFECE4]">
                      {imgErrors[cat.id] ? (
                        <div className={`flex h-full w-full items-end bg-gradient-to-br ${cat.fallbackBg} p-5`}>
                          <span className="font-display text-xl font-bold text-[#1A241E]">{cat.title}</span>
                        </div>
                      ) : (
                        <img
                          src={cat.image}
                          alt={cat.alt}
                          onError={() => markImgError(cat.id)}
                          className="h-full w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                        />
                      )}
                    </div>
                    <div className="flex flex-1 flex-col justify-between p-5">
                      <div>
                        <div className="flex items-baseline justify-between gap-2">
                          <h3 className="font-display text-xl font-bold text-[#1A241E]">{cat.title}</h3>
                          <span className="tabular-display text-sm font-semibold text-[#1E4D3B]">{cat.price}</span>
                        </div>
                        <p className="mt-2 text-sm leading-relaxed text-[#5B665F]">{cat.description}</p>
                      </div>
                    </div>
                  </article>
                </ScrollReveal>
              ))}
            </div>
          </div>
        </section>

        <section id="metodo" className="scroll-mt-20 border-t border-[#E2DFD5] bg-[#F6F5F0] py-16 lg:py-20">
          <div className="mx-auto max-w-[1280px] px-5 lg:px-10">
            <ScrollReveal>
              <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[#1E4D3B]">
                Método Operacional
              </div>
              <h2 className="mt-2 font-display text-3xl font-bold tracking-[-0.025em] text-[#1A241E]">
                Preserva todo o rigor diário em cada unidade.
              </h2>

              <div className="mt-8 grid gap-6 md:grid-cols-3">
                {[
                  {
                    icon: Layers,
                    title: 'Lotes FEFO auditáveis',
                    text: 'Cada compra e transferência preserva validade e origem. As vendas abatem sempre primeiro os lotes mais próximos do vencimento.',
                  },
                  {
                    icon: Target,
                    title: 'Metas por turno',
                    text: 'Distribuição automática entre turno diurno e noturno adaptada à capacidade e horários configurados em cada loja.',
                  },
                  {
                    icon: RefreshCw,
                    title: 'Transferências bilaterais',
                    text: 'Código único partilhado entre loja de origem e destino, sem dupla contagem e mantendo a validade original do lote.',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div key={item.title} className="rounded-2xl border border-[#E2DFD5] bg-white p-6">
                      <Icon className="h-5 w-5 text-[#1E4D3B]" />
                      <h3 className="mt-4 font-display text-base font-bold text-[#1A241E]">{item.title}</h3>
                      <p className="mt-2 text-sm leading-relaxed text-[#5B665F]">{item.text}</p>
                    </div>
                  );
                })}
              </div>
            </ScrollReveal>
          </div>
        </section>

        <section id="seguranca" className="scroll-mt-20 border-t border-[#E2DFD5] bg-white py-16 lg:py-20">
          <div className="mx-auto flex max-w-[1280px] flex-col justify-between gap-8 px-5 lg:flex-row lg:items-center lg:px-10">
            <div className="max-w-[58ch]">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#1E4D3B]">
                <ShieldCheck className="h-4 w-4" />
                <span>Isolamento & Privacidade</span>
              </div>
              <h2 className="mt-2 font-display text-3xl font-bold tracking-[-0.025em] text-[#1A241E]">
                Os dados operacionais de cada loja são privados.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#5B665F]">
                Cada utilizador inicia sessão com credenciais individuais e nível de acesso validado
                no servidor (Administrador, Gerente, Operador ou Visualização). Nenhum dado de
                estoque, vendas ou relatórios é exposto antes da autenticação.
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToLogin}
              className="pressable inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1E4D3B] px-6 text-sm font-semibold text-white hover:bg-[#163B2D]"
            >
              <Lock className="h-4 w-4" />
              <span>Aceder à plataforma</span>
            </button>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E2DFD5] bg-[#F6F5F0] py-8">
        <div className="mx-auto flex max-w-[1280px] flex-col justify-between gap-4 px-5 text-xs text-[#5B665F] sm:flex-row sm:items-center lg:px-10">
          <div className="max-w-[65ch] leading-relaxed">
            <strong className="font-semibold text-[#1A241E]">Gestor de Estoque de Sumos</strong> ·
            Iniciativa operacional independente multi-unidade. Não é um produto corporativo oficial
            da Honest Greens.
          </div>
          <button
            type="button"
            onClick={onGoToLogin}
            className="self-start font-medium text-[#1E4D3B] hover:underline sm:self-center whitespace-nowrap"
          >
            {needsBootstrap ? 'Configurar Acesso' : 'Iniciar Sessão'}
          </button>
        </div>
      </footer>
    </div>
  );
}

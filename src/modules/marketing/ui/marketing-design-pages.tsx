'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Link } from '@/shared/i18n/navigation';
import { MarketingDsPicker } from './marketing-ds-picker';
import { MarketingMassing } from './marketing-massing';
import './marketing-ds.css';

type Block = { title: string; body: string };
type FaqGroup = { id: string; title: string; items: { q: string; a: string }[] };

function useMarketingCopy() {
  const t = useTranslations('marketing');
  return {
    t,
    questions: t.raw('questions.items') as string[],
    problems: t.raw('problem.points') as Block[],
    steps: t.raw('howItWorks.steps') as string[],
    blocks: t.raw('capabilities.blocks') as Block[],
    chips: t.raw('audience.chips') as string[],
    stories: t.raw('valueStories') as Block[],
    faq: t.raw('faq.groups') as FaqGroup[],
  };
}

function SignIn({ label }: { label: string }) {
  return (
    <Link href="/sign-in" className="pf-mkt-signin">
      {label}
    </Link>
  );
}

function PickerRow({ children }: { children?: ReactNode }) {
  return (
    <div className="pf-mkt-picker-row">
      <MarketingDsPicker />
      {children}
    </div>
  );
}

export function MarketingPageA({ showDemo }: { showDemo: boolean }) {
  const { t, questions, problems, steps, blocks, chips, faq } = useMarketingCopy();
  return (
    <article className="pf-mkt-a" data-pf-public-homepage data-pf-mkt="a" data-pf-region="marketing">
      <header className="pf-mkt-a-nav">
        <strong>{t('hero.brand')}</strong>
        <nav aria-label={t('header.navLabel')}>
          <a href="#proof">{t('header.capabilities')}</a>
          <a href="#flow">{t('header.howItWorks')}</a>
          <a href="#faq">{t('header.faq')}</a>
        </nav>
        <PickerRow>
          <SignIn label={t('header.signIn')} />
        </PickerRow>
      </header>
      <section className="pf-mkt-a-hero" id="hero">
        <div>
          <p className="pf-mkt-kicker">{t('hero.brand')}</p>
          <h1>{t('hero.title')}</h1>
          <p>{t('hero.subtitle')}</p>
          <div className="pf-mkt-actions">
            <SignIn label={t('hero.primaryCta')} />
            <a href="#flow">{t('hero.secondaryCta')}</a>
            {showDemo ? <Link href="/demo">{t('hero.demoCta')}</Link> : null}
          </div>
        </div>
        <div className="pf-mkt-a-frame" aria-hidden>
          <div className="pf-mkt-a-frame-bar">
            <i />
            <i />
            <i />
          </div>
          <div className="pf-mkt-a-frame-body">
            <aside>
              <span>{t('header.howItWorks')}</span>
              <span>{t('header.capabilities')}</span>
              <span>{t('header.faq')}</span>
            </aside>
            <div>
              <strong>{t('questions.title')}</strong>
              <div className="pf-mkt-a-bars">
                <i style={{ height: '46%' }} />
                <i style={{ height: '72%' }} />
                <i style={{ height: '58%' }} />
                <i style={{ height: '88%' }} />
                <i style={{ height: '40%' }} />
              </div>
              <small>{t('footer.bookkeepingNote')}</small>
            </div>
          </div>
        </div>
      </section>
      <section id="proof" className="pf-mkt-a-proof">
        <h2>{t('questions.title')}</h2>
        <ul>
          {questions.map((question) => (
            <li key={question}>{question}</li>
          ))}
        </ul>
      </section>
      <section className="pf-mkt-a-caps" id="capabilities">
        <h2>{t('capabilities.title')}</h2>
        <ul>
          {blocks.map((block) => (
            <li key={block.title}>
              <h3>{block.title}</h3>
              <p>{block.body}</p>
            </li>
          ))}
        </ul>
      </section>
      <section id="flow" className="pf-mkt-a-flow">
        <h2>{t('howItWorks.title')}</h2>
        <ol>
          {steps.map((step, index) => (
            <li key={step}>
              <span>{index + 1}</span>
              {step}
            </li>
          ))}
        </ol>
      </section>
      <section className="pf-mkt-a-surfaces">
        <h2>{t('audience.teamTitle')}</h2>
        <p>{t('audience.teamBody')}</p>
        <ul>
          {chips.map((chip) => (
            <li key={chip}>{chip}</li>
          ))}
        </ul>
        <div className="pf-mkt-a-surfaces-grid">
          {problems.map((point) => (
            <article key={point.title}>
              <h3>{point.title}</h3>
              <p>{point.body}</p>
            </article>
          ))}
        </div>
      </section>
      <FaqSection title={t('faq.title')} groups={faq} />
      <Cta title={t('finalCta.title')} body={t('finalCta.body')} cta={t('finalCta.cta')} note={t('footer.bookkeepingNote')} />
    </article>
  );
}

export function MarketingPageB({ showDemo }: { showDemo: boolean }) {
  const { t, steps, blocks, stories, faq } = useMarketingCopy();
  return (
    <article className="pf-mkt-b" data-pf-public-homepage data-pf-mkt="b" data-pf-region="marketing">
      <nav className="pf-mkt-b-nav" aria-label={t('header.navLabel')}>
        <span>{t('hero.brand')}</span>
        <a href="#product">{t('header.capabilities')}</a>
        <a href="#flow">{t('header.howItWorks')}</a>
        <a href="#faq">{t('header.faq')}</a>
        <PickerRow>
          <SignIn label={t('header.signIn')} />
        </PickerRow>
      </nav>
      <header className="pf-mkt-b-hero" id="hero">
        <p>{t('hero.brand')}</p>
        <h1>{t('hero.title')}</h1>
        <p>{t('hero.subtitle')}</p>
        <div className="pf-mkt-actions">
          <SignIn label={t('hero.primaryCta')} />
          {showDemo ? <Link href="/demo">{t('hero.demoCta')}</Link> : null}
        </div>
      </header>
      <section id="product" className="pf-mkt-b-split">
        <article>
          <h2>{t('problem.title')}</h2>
          <table>
            <tbody>
              {blocks.slice(0, 6).map((block) => (
                <tr key={block.title}>
                  <th scope="row">{block.title}</th>
                  <td>{block.body}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
        <aside className="pf-mkt-b-plan" aria-hidden>
          <span />
          <span />
          <span />
          <span />
          <small>{t('footer.bookkeepingNote')}</small>
        </aside>
      </section>
      <section id="flow" className="pf-mkt-b-flow">
        <h2>{t('howItWorks.title')}</h2>
        <ol>
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </section>
      <section className="pf-mkt-b-modules">
        {stories.map((story) => (
          <article key={story.title}>
            <h3>{story.title}</h3>
            <p>{story.body}</p>
          </article>
        ))}
      </section>
      <FaqSection title={t('faq.title')} groups={faq} />
      <Cta title={t('finalCta.title')} body={t('finalCta.body')} cta={t('finalCta.cta')} note={t('footer.bookkeepingNote')} />
    </article>
  );
}

export function MarketingPageC({ showDemo }: { showDemo: boolean }) {
  const { t, steps, blocks, faq } = useMarketingCopy();
  return (
    <article className="pf-mkt-c" data-pf-public-homepage data-pf-mkt="c" data-pf-region="marketing">
      <header className="pf-mkt-c-nav">
        <strong>{t('hero.brand')}</strong>
        <nav aria-label={t('header.navLabel')}>
          <a href="#hero">{t('hero.brand')}</a>
          <a href="#proof">{t('header.capabilities')}</a>
          <a href="#flow">{t('header.howItWorks')}</a>
          <a href="#faq">{t('header.faq')}</a>
        </nav>
        <PickerRow>
          <SignIn label={t('header.signIn')} />
        </PickerRow>
        <p>{t('footer.bookkeepingNote')}</p>
      </header>
      <section className="pf-mkt-c-hero" id="hero" data-pf-mkt-reveal="">
        <div>
          <p className="pf-mkt-kicker">{t('hero.brand')}</p>
          <h1>{t('hero.title')}</h1>
          <p>{t('hero.subtitle')}</p>
          <div className="pf-mkt-actions">
            <SignIn label={t('hero.primaryCta')} />
            <a href="#flow">{t('hero.secondaryCta')}</a>
            {showDemo ? <Link href="/demo">{t('hero.demoCta')}</Link> : null}
          </div>
        </div>
        <MarketingMassing />
      </section>
      <section id="proof" className="pf-mkt-c-frames" data-pf-mkt-reveal="">
        <h2>{t('capabilities.title')}</h2>
        <div>
          {blocks.slice(0, 3).map((block) => (
            <article key={block.title}>
              <header>
                <i />
                <i />
                <i />
                <span>{block.title}</span>
              </header>
              <p>{block.body}</p>
              <div className="pf-mkt-c-bars" aria-hidden>
                <i style={{ height: '40%' }} />
                <i style={{ height: '70%' }} />
                <i style={{ height: '55%' }} />
                <i style={{ height: '86%' }} />
              </div>
            </article>
          ))}
        </div>
      </section>
      <section id="flow" className="pf-mkt-c-flow" data-pf-mkt-reveal="">
        <h2>{t('howItWorks.title')}</h2>
        <ol>
          {steps.map((step, index) => (
            <li key={step}>
              <span>{index + 1}</span>
              {step}
            </li>
          ))}
        </ol>
      </section>
      <FaqSection title={t('faq.title')} groups={faq} />
      <Cta title={t('finalCta.title')} body={t('finalCta.body')} cta={t('finalCta.cta')} note={t('footer.bookkeepingNote')} />
    </article>
  );
}

function FaqSection({ title, groups }: { title: string; groups: FaqGroup[] }) {
  return (
    <section id="faq" className="pf-mkt-faq">
      <h2>{title}</h2>
      {groups.map((group) => (
        <div key={group.id}>
          <h3>{group.title}</h3>
          {group.items.map((item) => (
            <details key={item.q}>
              <summary>{item.q}</summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      ))}
    </section>
  );
}

function Cta({ title, body, cta, note }: { title: string; body: string; cta: string; note: string }) {
  return (
    <section className="pf-mkt-cta" id="cta">
      <div>
        <h2>{title}</h2>
        <p>{body}</p>
        <p>{note}</p>
      </div>
      <SignIn label={cta} />
    </section>
  );
}

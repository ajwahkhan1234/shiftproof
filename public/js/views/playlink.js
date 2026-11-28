/** A doorway to Payday Panic from inside the app. */
import { icon } from '../ui.js';

export function renderPlayLink(ctx) {
  const { body, setTitle } = ctx;
  setTitle('Payday Panic', 'A retro arcade game on the same contracts');
  body.innerHTML = `
    <section class="panel sp-play">
      <div class="panel__body">
        <div class="sp-play__art" aria-hidden="true"></div>
        <h2>Dodge the shady boss. Get paid anyway.</h2>
        <p class="muted">Every boss trick comes from a real wage-theft case. Every clock-in and every payout in
          the game is a real transaction on the same PayrollEscrow contract — with a separate demo employer, so it
          never touches real pay.</p>
        <div class="btn-row" style="margin-top:16px">
          <a class="btn btn--primary btn--lg" href="/play" target="_blank" rel="noopener">${icon('coffee')}Play now</a>
          <a class="btn btn--lg" href="/party" target="_blank" rel="noopener">${icon('users')}Party mode (big screen)</a>
        </div>
      </div>
    </section>`;
}

/** The button that explains the marks in the draft. Each sample has the look it has there. */
export function Legend() {
  return (
    <>
      <button className="info" popoverTarget="legend" aria-label="What the marks mean" title="What the marks mean">
        i
      </button>
      <div id="legend" className="menu below legend" popover="auto" role="group" aria-label="What the marks mean">
        <dl>
          <dt>
            <i className="review-sign" />
          </dt>
          <dd>
            <strong>Citation.</strong> The AI thinks that this sentence needs a source, or found one for it. Point at the sign to look, or click it to keep the card open.
          </dd>
          <dt>
            <i className="review-sign review-sign-warning" />
          </dt>
          <dd>
            <strong>Warning.</strong> The AI thinks that a reader may not follow this sentence, or that one of your papers says something else.
          </dd>
          <dt>
            <span className="language-mark">teh</span>
          </dt>
          <dd>
            <strong>Spelling or grammar.</strong> Point at the word to fix it.
          </dd>
          <dt>
            <span className="review-cited">[Lee 2020]</span>
          </dt>
          <dd>
            <strong>Cited for you.</strong> The app added this citation. Point at it to keep or remove it.
          </dd>
          <dt>
            <span className="cite-unconfirmed">[Lee 2020]</span>
          </dt>
          <dd>
            <strong>Not confirmed.</strong> Check the details of this paper in the list on the left.
          </dd>
        </dl>
        <p className="muted">A sentence is colored only while its card is open. Focus hides all marks.</p>
      </div>
    </>
  )
}

// The landscape shares the page palette. Reuse the same architectural and
// botanical details across the login illustration and the smaller student banner.
export function CampusScene() {
  return (
    <svg className="campus-scene" viewBox="0 0 800 650" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="var(--sky)" />
          <stop offset=".57" stopColor="var(--dawn)" />
          <stop offset=".98" stopColor="var(--horizon)" />
        </linearGradient>
        <radialGradient id="halo">
          <stop stopColor="var(--glow)" stopOpacity=".72" />
          <stop offset="1" stopColor="var(--glow)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="lawn" x2="0" y2="1">
          <stop stopColor="var(--meadow)" />
          <stop offset="1" stopColor="var(--garden)" />
        </linearGradient>
        <linearGradient id="wall">
          <stop stopColor="var(--stone)" />
          <stop offset="1" stopColor="var(--brick)" />
        </linearGradient>
        <linearGradient id="road" x2=".4" y2="1">
          <stop stopColor="var(--path)" />
          <stop offset="1" stopColor="var(--meadow)" />
        </linearGradient>
        <path id="cloud" d="M0 0q18-6 39-6 16-16 41-10 12-16 40-13 19-39 61-34 31 3 47 36 36-8 52 14 40-5 55 4l68 6-132 3Z" />
        <path id="star" d="M0-5Q0 0 4 0 0 0 0 5 0 0-4 0 0 0 0-5" />
        <path id="bird" d="M0 0q9 0 14 7Q19-3 29-4q-11 4-14 15Q9 3 0 0" />
        <g id="fir">
          <path fill="currentColor" d="M0 0l-11 45 6-3-13 29 8-4-14 30 10-3-17 34 26-5v20h9v-21l26 6-16-35 10 4-15-32 9 5-14-31 7 4Z" />
          <path opacity=".3" fill="var(--near)" d="m0 3 2 56-8 29 6-3-9 31 27 9-13-4 23 6-15-34 10 4-15-32 9 5-14-31 7 4Z" />
        </g>
        <g id="tree">
          <path fill="currentColor" d="M-6 118q-30 8-43-14-21-2-24-19-18-26 9-38-1-21 14-25-4-23 18-25 10-21 31-11 19-12 35 8 22 1 23 27 24 9 16 31 17 9 11 32 1 28-27 29-21 20-63 5Z" />
          <path fill="var(--trees)" opacity=".32" d="M-63 97q37 10 49-10 37 9 40-26 28-11 20-45 22 11 23 33 18 8 14 33 2 29-26 31-19 20-63 5-30 8-43-14Z" />
          <path fill="var(--near)" d="M-7 176q7-34 2-64L-43 64l37 36 3-80 6 54 29-39L4 86l2 34 30-31-29 44 7 43Z" />
        </g>
        <g id="window">
          <rect x="-2" y="-2" width="15" height="25" fill="var(--stone)" />
          <rect width="11" height="21" fill="var(--glass)" />
          <path fill="var(--light)" d="M0 0h11v6H0z" />
          <path stroke="var(--roof)" strokeWidth="1.4" d="M5.5 0v21M0 6h11M0 14h11" />
          <path d="M-3 24h17" stroke="var(--shade)" strokeWidth="2" />
        </g>
        <g id="wing">
          <path fill="var(--roof)" d="M0 0h118l-10-29H19Z" />
          <path fill="var(--roof-light)" d="M0 0h69l14-29H19Z" />
          <path fill="var(--brick)" d="M6 3h105v79H6z" />
          <path fill="var(--shade)" d="M6 3h105v7H6zM6 39h104v6H6z" />
          <path stroke="var(--stone)" strokeWidth="4" d="M0 2h118M5 41h106M3 80h110" />
          {[15, 38, 61, 84].map(x => (
            <g key={x} transform={`translate(${x} 0)`}>
              <use href="#window" y="13" />
              <use href="#window" y="51" />
              <path d="M-6 5v73" stroke="var(--stone)" strokeWidth="3" />
            </g>
          ))}
        </g>
        <g id="column">
          <path fill="url(#wall)" d="M-6 4h12l2 79H-8Z" />
          <path fill="var(--shade)" d="M3 5h3l2 78H3Z" />
          <path fill="var(--stone)" d="M-10 0h20v5h-20zM-8 7H8v3H-8zM-10 79h20v6h-20z" />
        </g>
        <g id="lamp">
          <path fill="var(--near)" d="M-3 0h6l-1-61h-4ZM-5 0v-13H5V0ZM-5-59l-4-18 9-8 9 8-4 18Z" />
          <path fill="var(--glow)" d="M-5-74H5L3-63h-6Z" />
          <circle cx="0" cy="-70" r="22" fill="url(#halo)" />
        </g>
      </defs>
      <path fill="url(#sky)" d="M0 0h800v395H0z" />
      <circle cx="306" cy="213" r="184" fill="url(#halo)" opacity=".76" />
      <circle className="day" cx="306" cy="213" r="57" fill="var(--glow)" />
      <g className="night" fill="var(--glow)">
        <path d="M325 166a50 50 0 1 0 28 73 50 50 0 0 1-28-73" />
        {Array.from({length: 77}, (_, i) => (
          <circle key={i} cx={(i * 181) % 800} cy={(i * i * 29 + i * 83) % 277} r={i % 3 * .36 + .48} opacity={.48 + i % 5 * .12} />
        ))}
        <use href="#star" x="197" y="73" /><use href="#star" x="501" y="107" /><use href="#star" x="354" y="53" /><use href="#star" x="424" y="166" />
      </g>
      <g className="clouds" fill="var(--cloud)" opacity=".62">
        <use href="#cloud" transform="translate(-95 162) scale(1.1 .84)" />
        <use href="#cloud" transform="translate(450 143) scale(1.1 .88)" />
        <use href="#cloud" transform="translate(231 116) scale(.34 .21)" />
        <use href="#cloud" transform="translate(393 173) scale(.35 .12)" />
        <use href="#cloud" transform="translate(117 247) scale(.67 .39)" />
        <use href="#cloud" transform="translate(431 243) scale(.87 .55)" />
        <path d="m128 186 140-5 41 5Zm387-23 198-2-120 6ZM202 257h200l-122 5Z" />
      </g>
      <g className="day" fill="var(--forest)">
        <use href="#bird" transform="translate(340 145) scale(.77)" />
        <use href="#bird" transform="translate(365 130) scale(.48)" />
        <use href="#bird" transform="translate(372 159) scale(.63)" />
        <use href="#bird" transform="translate(503 225) scale(.43)" />
      </g>
      <path fill="var(--peaks)" d="M0 214l63 29 62 27 77-22 47 33 61-15 36 21 74 20 57-28 39 4 115-77 53 22 70-30 46 19v227H0Z" />
      <path fill="var(--cloud)" opacity=".34" d="m547 262 84-56 53 22-49-10-25 20 3-11-21 19-5-4ZM159 260l43-12 47 33-43-18-12 4 2-10Z" />
      <path fill="var(--ridge)" d="M0 245q83 41 163 41 64 4 139 41 53-7 96 12 82-28 130-27 43-42 113-43 85-39 159-35v205H0Z" />
      <path fill="var(--forest)" d="M0 279q141 9 261 69 49 22 122 31l227-58 190-35v153H0Z" />
      <g color="var(--forest)">
        {Array.from({length: 37}, (_, i) => (
          <use key={i} href="#fir" transform={`translate(${i * 23} ${315 + 55 * Math.sin(i / 12) - i % 4 * 9}) scale(.52)`} />
        ))}
      </g>
      <path fill="url(#lawn)" d="M0 400h800v250H0z" />
      <g transform="translate(408 0)">
        <path d="M-34 357v-87h68v87Z" fill="var(--brick)" />
        <path d="M-34 274h68v9h-68zm54 6h14v67H20Z" fill="var(--shade)" />
        <path d="M-32 275v68M32 275v68M-38 274h76" fill="none" stroke="var(--stone)" strokeWidth="6" />
        <path d="M-43 271q29-19 43-71 14 52 43 71Z" fill="var(--roof)" />
        <path d="M-43 271q29-19 43-71l-8 71Z" fill="var(--roof-light)" />
        <path stroke="var(--roof)" strokeWidth="3" d="M0 217v-35" />
        <circle r="4" cy="205" fill="var(--stone)" />
        <circle cy="301" r="19" fill="var(--roof)" />
        <circle cy="301" r="15" fill="var(--light)" />
        <path d="M-8 295l8 6 5-11" stroke="var(--roof)" strokeWidth="2.6" fill="none" strokeLinecap="round" />
        <use href="#wing" x="-181" y="365" />
        <use href="#wing" transform="translate(181 365) scale(-1 1)" />
        <path d="M-86 359H86v89H-86Z" fill="var(--shade)" />
        <path fill="var(--glass)" d="M-18 447v-47a18 18 0 0 1 36 0v47ZM-55 430v-32a9 9 0 0 1 18 0v32Zm92 0v-32a9 9 0 0 1 18 0v32Z" />
        <path fill="var(--light)" d="M-14 400a14 14 0 0 1 28 0ZM-53 427v-29a7 7 0 0 1 14 0v29Zm92 0v-29a7 7 0 0 1 14 0v29Z" />
        <path stroke="var(--roof)" strokeWidth="2.5" d="M0 403v45m-46-59v39m92-39v39m-99-25h14m78 0h14" />
        {[-77,-48,-24,24,48,77].map(x => <use key={x} href="#column" x={x} y="363" />)}
        <path d="M-102 357 0 312l102 45Z" fill="var(--roof)" />
        <path d="M-97 358 0 318l97 40v6H-97Z" fill="var(--stone)" />
        <path d="M-72 353 0 325l72 28Z" fill="var(--brick)" />
        <circle cy="342" r="8" fill="var(--stone)" />
        <path stroke="var(--shade)" strokeWidth="3" d="M-94 362H94" />
        {[0,1,2,3].map(i => (
          <rect key={i} fill={i % 2 ? "var(--shade)" : "var(--stone)"} x={-91 - i * 4} y={447 + i * 4} width={182 + i * 8} height="4" />
        ))}
      </g>
      <path fill="url(#road)" d="M345 463h114q-118 30 15 60 151 27 56 127H164q78-56 222-77 134-20 4-43-162-29-45-67Z" />
      <path fill="var(--stone)" opacity=".5" d="M296 473h115l-37 3H256Zm100 92h45l-8 3h-64Zm-86-58h110l45 3H327Zm-60 93h151l-69 6h-98Z" />
      <path fill="var(--garden)" d="M0 374q150 25 275 89l-83-6 105 26Q147 481 0 533Zm800 0q-172 10-254 87l99-7-137 39 292-1Z" />
      <g color="var(--trees)">
        <use href="#fir" transform="translate(260 355) scale(.81)" />
        <use href="#fir" transform="translate(224 298) scale(1.23)" />
        <use href="#fir" transform="translate(586 316) scale(1.05)" />
        <use href="#fir" transform="translate(637 260) scale(1.5)" />
        <use href="#tree" transform="translate(291 394) scale(.45)" color="var(--leaves)" />
        <use href="#tree" transform="translate(542 398) scale(.43)" color="var(--leaves)" />
        <use href="#tree" transform="translate(203 378) scale(.75)" />
        <use href="#tree" transform="translate(639 373) scale(.83)" />
      </g>
      <use href="#lamp" transform="translate(275 519) scale(.82)" />
      <use href="#lamp" transform="translate(543 519) scale(.82)" />
      <g color="var(--garden)">
        <use href="#tree" transform="translate(123 297) scale(1.55)" color="var(--leaves)" />
        <use href="#tree" transform="translate(704 310) scale(1.35)" color="var(--leaves)" />
      </g>
      <path fill="var(--trees)" d="M0 475q80-21 145 12 67-2 93 31 83 13 134 30Q252 573 166 650H0Zm800-34q-92 27-120 58-84-6-136 39 107 58-28 112h284Z" />
      <g color="var(--near)">
        <use href="#fir" transform="translate(118 309) scale(2.3)" />
        <use href="#fir" transform="translate(723 320) scale(2.5)" />
      </g>
      <path fill="var(--near)" d="M0 471q95-16 123 53 58-14 98 33 27-12 75 8-77 23-131 85H0Zm800 7q-102-4-159 55-46-5-87 18 61 38-38 99h284Z" />
      <path fill="var(--leaves)" d="m205 573-29-14 25 5-5-15 16 15 14-17-9 25zm378-6 9-15 2 9 18-12-11 16 31-3-34 12zM143 622l-27-29 29 14 5-20 9 23 40-29-29 44Z" />
    </svg>
  );
}

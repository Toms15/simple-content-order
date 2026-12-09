# Simple Content Order

Plugin WordPress che permette di definire a mano la sequenza dei contenuti di uno o più post type e di farla rispettare quando i contenuti vengono mostrati.

## Language

**Post type ordinabile**:
Un post type non gerarchico (articoli o CPT, mai le Pagine) per cui l'amministratore ha abilitato l'ordinamento.
_Avoid_: CPT abilitato, tipo ordinato

**Ordine manuale**:
La sequenza dei contenuti di un post type ordinabile, decisa da un utente e non derivata da data, titolo o altri campi.
_Avoid_: Ordinamento custom, posizione, priorità

**Pagina Ordina**:
La schermata, sotto il menu di ogni post type ordinabile, in cui si modifica l'ordine manuale con frecce o drag&drop.
_Avoid_: Pagina di riordino, sorter

**Pausa dell'ordinamento**:
Il periodo in cui un post type che è già stato ordinabile non lo è più, perché l'amministratore l'ha tolto dalle impostazioni di ordinamento o perché il plugin è inattivo. Finisce quando il post type torna ordinabile; i contenuti creati durante la pausa vanno allora in cima all'ordine manuale.
_Avoid_: Gap, disabilitazione, sospensione

**Impostazioni di ordinamento**:
La schermata in Strumenti in cui l'amministratore sceglie quali post type sono ordinabili.
_Avoid_: Opzioni, pagina settings

**Ripristino dell'ordine manuale**:
Il riportare, dalla Pagina Ordina, l'ordine manuale di un post type ordinabile alla sequenza per data di pubblicazione (dal più recente), la stessa della prima abilitazione. Il post type resta ordinabile e il ripristino vale solo una volta salvato, come ogni altra modifica dell'ordine manuale.
_Avoid_: Reset, ordine custom, reinizializzazione

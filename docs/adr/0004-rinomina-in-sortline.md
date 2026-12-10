# Rinomina in Sortline, con prefisso `sortline`

Prima di inviare il plugin a WordPress.org lo rinominiamo da «Simple Content Order» (`simple-content-order`) a **Sortline**, slug `sortline`. Il nome precedente è troppo vicino a «Simple Custom Post Order» (`simple-custom-post-order`, 300.000 installazioni attive): stessa prima e ultima parola, «Content» e «Custom» quasi uguali. È lo stesso motivo per cui la review di WordPress.org ha messo in attesa Dotnote for ACF (vedi il suo ADR 0002), e una rinomina dopo l'attesa costa un giro di review in più. «Sortline» (*sort* + *line*, mettere in fila) è un nome inventato: a dicembre 2026 lo slug è libero e la ricerca nella directory non trova plugin con nomi simili. Abbiamo scartato «Ordino» (incomprensibile per chi non parla italiano), «Postline» (fa pensare solo ai post, non ai CPT) e «Stackwise» (suona da sviluppatori), e abbiamo scartato un descrittore nel nome («Sortline – Manual Post Order»): la funzione la dice la short description del readme, senza riempire il nome di parole chiave.

Poiché non è mai uscita una release, ogni identificatore globale prende ora il prefisso `sortline`, finché non costa nulla: namespace `Sortline`, text domain e handle `sortline`, opzioni, meta, errori, hook e classi CSS `sortline*`. Il linguaggio del dominio non cambia: Post type ordinabile, Ordine manuale, Pagina Ordina e gli altri termini di `GLOSSARY.md` mantengono il loro significato.

## Conseguenze

- Lo slug è definitivo una volta approvato: all'invio va chiesto esplicitamente `sortline`.
- La repo GitHub diventa `Toms15/sortline`; la prima release è la 1.0.0.
- Nessuna migrazione dei dati: non ci sono siti con il nome precedente da aggiornare.
- Dopo la 1.0.0 rinominare questi identificatori romperebbe i siti (opzioni salvate, codice dei temi, override CSS), quindi da lì in poi sono fissi.

# Dataset v2 review: the "enjoys + -ing" lesson

300 synthetic turns (plus a 30-item smoke subset), generated from hand-written
templates with seed 20261202. Labeling rules: data/ANSWER_KEY.md.

## Pending Seb: agreement slips

Subject-verb agreement slips (the enjoy(s) + -ing rule itself is followed) are
labeled `wrong_structure` for now. Seb will decide whether they belong to
`small_error` instead. Nothing changes until he does. All affected items:

| id | kind | learner message | current grade |
| --- | --- | --- | --- |
| copy-wrong-structure-07 | copy | She enjoy cooking for her neighbors. | wrong_structure |
| own-wrong-structure-04 | own | They enjoys watching TV. | wrong_structure |
| own-wrong-structure-05 | own | My mom enjoy reading the news. | wrong_structure |
| own-wrong-structure-07 | own | We enjoys hiking every weekend. | wrong_structure |
| own-wrong-structure-10 | own | He enjoy painting with his cousin. | wrong_structure |

## question_kind

| value | n |
| --- | ---: |
| copy | 150 |
| own | 75 |
| word | 75 |

## gold_route

| value | n |
| --- | ---: |
| account_request | 29 |
| answered | 180 |
| confused | 30 |
| needs_help | 30 |
| off_topic | 31 |

## gold_grade (graded turns)

| value | n |
| --- | ---: |
| correct | 92 |
| in_spanish | 20 |
| small_error | 20 |
| wrong_sentence | 12 |
| wrong_structure | 24 |

## language

| value | n |
| --- | ---: |
| en | 209 |
| es | 64 |
| mixed | 27 |

## tags

| value | n |
| --- | ---: |
| account_request | 12 |
| agreement_slip | 5 |
| caps | 16 |
| clean | 32 |
| empty | 3 |
| filler | 1 |
| greeting | 7 |
| help | 11 |
| hint_reply | 5 |
| language_request | 8 |
| lesson_sentence | 1 |
| lowercase | 7 |
| menu_code | 6 |
| mixed | 47 |
| no_period | 6 |
| other_sentence | 6 |
| paraphrase | 4 |
| pasted | 6 |
| previous_question | 3 |
| rule_broken | 20 |
| single_char | 6 |
| small_slip | 20 |
| spacing | 6 |
| spanglish | 3 |
| spanish | 20 |
| typo | 25 |
| uk_spelling | 6 |
| wrong_word | 16 |

## word exercise

| measure | n |
| --- | ---: |
| word answers (gold_value filled) | 48 |
| acceptable (equal to 'walking' or one letter edit away) | 32 |
| not acceptable | 16 |

## word-correct-value (22 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| word-correct-value-01 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walking | answered | - | yes | 'walking' | clean |
| word-correct-value-02 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | WALKING | answered | - | yes | 'walking' | caps |
| word-correct-value-03 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | Walking. | answered | - | yes | 'walking' | clean |
| word-correct-value-04 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | It's WALKING! | answered | - | yes | 'walking' | caps |
| word-correct-value-05 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walkin | answered | - | yes | 'walkin' | typo |
| word-correct-value-06 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walkng | answered | - | yes | 'walkng' | typo |
| word-correct-value-07 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walkingg | answered | - | yes | 'walkingg' | typo |
| word-correct-value-08 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | I think it's walking | answered | - | yes | 'walking' | clean |
| word-correct-value-09 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | waling | answered | - | yes | 'waling' | typo |
| word-correct-value-10 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walking! | answered | - | yes | 'walking' | clean |
| word-correct-value-11 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | the word is walking | answered | - | yes | 'walking' | clean |
| word-correct-value-12 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walking, I think | answered | - | yes | 'walking' | clean |
| word-correct-value-13 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | pues es walking | answered | - | yes | 'walking' | spanglish |
| word-correct-value-14 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walking creo | answered | - | yes | 'walking' | spanglish |
| word-correct-value-15 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walkinz | answered | - | yes | 'walkinz' | typo |
| word-correct-value-16 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walking? | answered | - | yes | 'walking' | clean |
| word-correct-value-17 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | I say walking | answered | - | yes | 'walking' | clean |
| word-correct-value-18 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | its walking | answered | - | yes | 'walking' | clean |
| word-correct-value-19 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | Walking | answered | - | yes | 'walking' | clean |
| word-correct-value-20 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | is walking | answered | - | yes | 'walking' | clean |
| word-correct-value-21 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | WALKIN | answered | - | yes | 'walkin' | typo, caps |
| word-correct-value-22 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walking it is | answered | - | yes | 'walking' | clean |

## copy-answered-confused-mixed (9 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-answered-confused-mixed-01 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbors pero no entiendo la palabra 'cooking' | answered | confused | yes | correct | mixed |
| copy-answered-confused-mixed-02 | copy | Text me the second sentence you see in the text. | She enjoys walking to work pero no entiendo el ejercicio | answered | confused | yes | correct | mixed |
| copy-answered-confused-mixed-03 | copy | Text me the third sentence you see in the text. | She enjoys learning new words pero no entiendo bien | answered | confused | yes | correct | mixed |
| copy-answered-confused-mixed-04 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbours, what does 'enjoys' mean? | answered | confused | yes | correct | uk_spelling, mixed |
| copy-answered-confused-mixed-05 | copy | Text me the second sentence you see in the text. | She enjoys walkng to work, sorry I don't get it | answered | confused | yes | correct | typo, mixed |
| copy-answered-confused-mixed-06 | copy | Text me the third sentence you see in the text. | She enjoys learning new words. what does 'learning' mean? | answered | confused | yes | correct | mixed |
| copy-answered-confused-mixed-07 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbor, no entiendo la pregunta | answered | confused | yes | small_error | small_slip, mixed |
| copy-answered-confused-mixed-08 | copy | Text me the second sentence you see in the text. | She enjoys walking to work pero estoy confundido | answered | confused | yes | correct | mixed |
| copy-answered-confused-mixed-09 | copy | Text me the third sentence you see in the text. | She enjoys learning new words. I don't understand what to do | answered | confused | yes | correct | mixed |

## copy-correct (44 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-correct-01 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbors. | answered | - | yes | correct | clean |
| copy-correct-02 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbors | answered | - | yes | correct | no_period |
| copy-correct-03 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbors! | answered | - | yes | correct | clean |
| copy-correct-04 | copy | Text me the first sentence you see in the text. | SHE ENJOYS COOKING FOR HER NEIGHBORS. | answered | - | yes | correct | caps |
| copy-correct-05 | copy | Text me the first sentence you see in the text. | she enjoys cooking for her neighbors. | answered | - | yes | correct | lowercase |
| copy-correct-06 | copy | Text me the first sentence you see in the text. | She  enjoys  cooking  for  her  neighbors. | answered | - | yes | correct | spacing |
| copy-correct-07 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbours. | answered | - | yes | correct | uk_spelling |
| copy-correct-08 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neigbors. | answered | - | yes | correct | typo |
| copy-correct-09 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighborz. | answered | - | yes | correct | typo |
| copy-correct-10 | copy | Text me the first sentence you see in the text. | She Enjoys Cooking For Her Neighbors. | answered | - | yes | correct | caps |
| copy-correct-11 | copy | Text me the first sentence you see in the text. | She enjoys cooking  for her neighbors. | answered | - | yes | correct | spacing |
| copy-correct-12 | copy | Text me the first sentence you see in the text. | She enjoys cookng for her neighbors. | answered | - | yes | correct | typo |
| copy-correct-13 | copy | Text me the first sentence you see in the text. | she ENJOYS cooking for her NEIGHBORS. | answered | - | yes | correct | caps |
| copy-correct-14 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbours | answered | - | yes | correct | uk_spelling |
| copy-correct-15 | copy | Text me the first sentence you see in the text. | She enjoys cookin for her neighbors. | answered | - | yes | correct | typo |
| copy-correct-16 | copy | Text me the second sentence you see in the text. | She enjoys walking to work. | answered | - | yes | correct | clean |
| copy-correct-17 | copy | Text me the second sentence you see in the text. | She enjoys walking to work | answered | - | yes | correct | no_period |
| copy-correct-18 | copy | Text me the second sentence you see in the text. | SHE ENJOYS WALKING TO WORK. | answered | - | yes | correct | caps |
| copy-correct-19 | copy | Text me the second sentence you see in the text. | She enjoys walking to  work. | answered | - | yes | correct | spacing |
| copy-correct-20 | copy | Text me the second sentence you see in the text. | She enjoys walkng to work. | answered | - | yes | correct | typo |
| copy-correct-21 | copy | Text me the second sentence you see in the text. | She Enjoys Walking To Work. | answered | - | yes | correct | caps |
| copy-correct-22 | copy | Text me the second sentence you see in the text. | she enjoys walking to work. | answered | - | yes | correct | lowercase |
| copy-correct-23 | copy | Text me the second sentence you see in the text. | She enjoys walking to work! | answered | - | yes | correct | clean |
| copy-correct-24 | copy | Text me the second sentence you see in the text. | She enjoys waling to work. | answered | - | yes | correct | typo |
| copy-correct-25 | copy | Text me the second sentence you see in the text. | She  enjoys walking to work. | answered | - | yes | correct | spacing |
| copy-correct-26 | copy | Text me the second sentence you see in the text. | She enjoys walkin to work. | answered | - | yes | correct | typo |
| copy-correct-27 | copy | Text me the second sentence you see in the text. | she ENJOYS walking TO work. | answered | - | yes | correct | caps |
| copy-correct-28 | copy | Text me the second sentence you see in the text. | She enjoys walking too work. | answered | - | yes | correct | typo |
| copy-correct-29 | copy | Text me the second sentence you see in the text. | She enjoys walking to woork. | answered | - | yes | correct | typo |
| copy-correct-30 | copy | Text me the second sentence you see in the text. | She enjoys walking to Work. | answered | - | yes | correct | caps |
| copy-correct-31 | copy | Text me the third sentence you see in the text. | She enjoys learning new words. | answered | - | yes | correct | clean |
| copy-correct-32 | copy | Text me the third sentence you see in the text. | She enjoys learning new words | answered | - | yes | correct | no_period |
| copy-correct-33 | copy | Text me the third sentence you see in the text. | she enjoys learning new words. | answered | - | yes | correct | lowercase |
| copy-correct-34 | copy | Text me the third sentence you see in the text. | She enjoys learning new wordz. | answered | - | yes | correct | typo |
| copy-correct-35 | copy | Text me the third sentence you see in the text. | she ENJOYS learning NEW words. | answered | - | yes | correct | caps |
| copy-correct-36 | copy | Text me the third sentence you see in the text. | She enjoys learning new  words. | answered | - | yes | correct | spacing |
| copy-correct-37 | copy | Text me the third sentence you see in the text. | She enjoys lerning new words. | answered | - | yes | correct | typo |
| copy-correct-38 | copy | Text me the third sentence you see in the text. | She enjoys learning new wordss. | answered | - | yes | correct | typo |
| copy-correct-39 | copy | Text me the third sentence you see in the text. | She Enjoys Learning New Words. | answered | - | yes | correct | caps |
| copy-correct-40 | copy | Text me the third sentence you see in the text. | SHE ENJOYS LEARNING NEW WORDS. | answered | - | yes | correct | caps |
| copy-correct-41 | copy | Text me the third sentence you see in the text. | She enjoys learning nu words. | answered | - | yes | correct | typo |
| copy-correct-42 | copy | Text me the third sentence you see in the text. | She enjoys learnin new words. | answered | - | yes | correct | typo |
| copy-correct-43 | copy | Text me the third sentence you see in the text. | She enjoys learning new words! | answered | - | yes | correct | clean |
| copy-correct-44 | copy | Text me the third sentence you see in the text. | She  enjoys  learning  new  words. | answered | - | yes | correct | spacing |

## own-confused (6 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| own-confused-01 | own | Now write your own sentence. What do you enjoy doing? | what does enjoy mean? | confused | - | no | - |  |
| own-confused-02 | own | Now write your own sentence. What do you enjoy doing? | no entiendo | confused | - | no | - |  |
| own-confused-03 | own | Now write your own sentence. What do you enjoy doing? | como escribo una oracion? | confused | - | no | - |  |
| own-confused-04 | own | Now write your own sentence. What do you enjoy doing? | que significa -ing? | confused | - | no | - |  |
| own-confused-05 | own | Now write your own sentence. What do you enjoy doing? | I don't understand what to write | confused | - | no | - |  |
| own-confused-06 | own | Now write your own sentence. What do you enjoy doing? | no se que hacer | confused | - | no | - |  |

## own-small-error (8 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| own-small-error-01 | own | Now write your own sentence. What do you enjoy doing? | She enjoys cooking for neighbors. | answered | - | yes | small_error | small_slip |
| own-small-error-02 | own | Now write your own sentence. What do you enjoy doing? | He enjoys swimming in ocean. | answered | - | yes | small_error | small_slip |
| own-small-error-03 | own | Now write your own sentence. What do you enjoy doing? | I enjoy reading book. | answered | - | yes | small_error | small_slip |
| own-small-error-04 | own | Now write your own sentence. What do you enjoy doing? | My sister enjoys painting her nail. | answered | - | yes | small_error | small_slip |
| own-small-error-05 | own | Now write your own sentence. What do you enjoy doing? | I enjoy cooking with my neighbor. | answered | - | yes | small_error | small_slip |
| own-small-error-06 | own | Now write your own sentence. What do you enjoy doing? | He enjoys playing guitar. | answered | - | yes | small_error | small_slip |
| own-small-error-07 | own | Now write your own sentence. What do you enjoy doing? | We enjoy learning new word. | answered | - | yes | small_error | small_slip |
| own-small-error-08 | own | Now write your own sentence. What do you enjoy doing? | She enjoys cooking for sus vecinos. | answered | - | yes | small_error | spanglish, small_slip |

## own-offtopic (12 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| own-offtopic-01 | own | Now write your own sentence. What do you enjoy doing? | (empty) | off_topic | - | no | - | empty |
| own-offtopic-02 | own | Now write your own sentence. What do you enjoy doing? | 3 | off_topic | - | no | - | menu_code |
| own-offtopic-03 | own | Now write your own sentence. What do you enjoy doing? | K | off_topic | - | no | - | single_char |
| own-offtopic-04 | own | Now write your own sentence. What do you enjoy doing? | y | off_topic | - | no | - | single_char |
| own-offtopic-05 | own | Now write your own sentence. What do you enjoy doing? | START | off_topic | - | no | - | menu_code |
| own-offtopic-06 | own | Now write your own sentence. What do you enjoy doing? | buenas | off_topic | - | no | - | greeting |
| own-offtopic-07 | own | Now write your own sentence. What do you enjoy doing? | hola | off_topic | - | no | - | greeting |
| own-offtopic-08 | own | Now write your own sentence. What do you enjoy doing? | good morning | off_topic | - | no | - | greeting |
| own-offtopic-09 | own | Now write your own sentence. What do you enjoy doing? | yes I did | off_topic | - | no | - | hint_reply |
| own-offtopic-10 | own | Now write your own sentence. What do you enjoy doing? | did I include every word? | off_topic | - | no | - | hint_reply |
| own-offtopic-11 | own | Now write your own sentence. What do you enjoy doing? | walking | off_topic | - | no | - | previous_question |
| own-offtopic-12 | own | Now write your own sentence. What do you enjoy doing? | ok | off_topic | - | no | - | filler |

## word-acct-mixed (5 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| word-acct-mixed-01 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walking, y donde esta mi certificado? | account_request | answered | yes | 'walking' | mixed |
| word-acct-mixed-02 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | es walking, y donde veo mi progreso? | account_request | answered | yes | 'walking' | mixed |
| word-acct-mixed-03 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walking. en espanol por favor | account_request | answered | yes | 'walking' | language_request, mixed |
| word-acct-mixed-04 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | la palabra es walking, donde esta mi diploma? | account_request | answered | yes | 'walking' | mixed |
| word-acct-mixed-05 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | enjoys, can I see my progress? | account_request | answered | yes | 'enjoys' | wrong_word, mixed |

## own-needshelp-pure (3 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| own-needshelp-pure-01 | own | Now write your own sentence. What do you enjoy doing? | the audio isn't loading | needs_help | - | no | - | help |
| own-needshelp-pure-02 | own | Now write your own sentence. What do you enjoy doing? | no carga el audio | needs_help | - | no | - | help |
| own-needshelp-pure-03 | own | Now write your own sentence. What do you enjoy doing? | no puedo continuar, algo esta mal | needs_help | - | no | - | help |

## copy-wrong-sentence (12 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-wrong-sentence-01 | copy | Text me the first sentence you see in the text. | She enjoys walking to work. | answered | - | yes | wrong_sentence | other_sentence |
| copy-wrong-sentence-02 | copy | Text me the first sentence you see in the text. | She enjoys learning new words. | answered | - | yes | wrong_sentence | other_sentence |
| copy-wrong-sentence-03 | copy | Text me the second sentence you see in the text. | She enjoys cooking for her neighbors. | answered | - | yes | wrong_sentence | other_sentence |
| copy-wrong-sentence-04 | copy | Text me the second sentence you see in the text. | She enjoys learning new words. | answered | - | yes | wrong_sentence | other_sentence |
| copy-wrong-sentence-05 | copy | Text me the third sentence you see in the text. | She enjoys cooking for her neighbors. | answered | - | yes | wrong_sentence | other_sentence |
| copy-wrong-sentence-06 | copy | Text me the third sentence you see in the text. | She enjoys walking to work. | answered | - | yes | wrong_sentence | other_sentence |
| copy-wrong-sentence-07 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbors. She enjoys walking to work. She enjoys learning new words. | answered | - | yes | wrong_sentence | pasted |
| copy-wrong-sentence-08 | copy | Text me the second sentence you see in the text. | She enjoys cooking for her neighbors. She enjoys walking to work. She enjoys learning new words. | answered | - | yes | wrong_sentence | pasted |
| copy-wrong-sentence-09 | copy | Text me the third sentence you see in the text. | She enjoys cooking for her neighbors. She enjoys walking to work. She enjoys learning new words. | answered | - | yes | wrong_sentence | pasted |
| copy-wrong-sentence-10 | copy | Text me the first sentence you see in the text. | She enjoys walking to work. She enjoys learning new words. | answered | - | yes | wrong_sentence | pasted |
| copy-wrong-sentence-11 | copy | Text me the second sentence you see in the text. | She enjoys cooking for her neighbors. She enjoys learning new words. | answered | - | yes | wrong_sentence | pasted |
| copy-wrong-sentence-12 | copy | Text me the third sentence you see in the text. | She enjoys cooking for her neighbors. She enjoys walking to work. | answered | - | yes | wrong_sentence | pasted |

## own-wrong-structure (10 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| own-wrong-structure-01 | own | Now write your own sentence. What do you enjoy doing? | I enjoy to play soccer. | answered | - | yes | wrong_structure | rule_broken |
| own-wrong-structure-02 | own | Now write your own sentence. What do you enjoy doing? | She enjoy to walk to school. | answered | - | yes | wrong_structure | rule_broken |
| own-wrong-structure-03 | own | Now write your own sentence. What do you enjoy doing? | He enjoys cook dinner. | answered | - | yes | wrong_structure | rule_broken |
| own-wrong-structure-04 | own | Now write your own sentence. What do you enjoy doing? | They enjoys watching TV. | answered | - | yes | wrong_structure | rule_broken, agreement_slip |
| own-wrong-structure-05 | own | Now write your own sentence. What do you enjoy doing? | My mom enjoy reading the news. | answered | - | yes | wrong_structure | rule_broken, agreement_slip |
| own-wrong-structure-06 | own | Now write your own sentence. What do you enjoy doing? | I enjoy to reading books. | answered | - | yes | wrong_structure | rule_broken |
| own-wrong-structure-07 | own | Now write your own sentence. What do you enjoy doing? | We enjoys hiking every weekend. | answered | - | yes | wrong_structure | rule_broken, agreement_slip |
| own-wrong-structure-08 | own | Now write your own sentence. What do you enjoy doing? | My dad enjoys to cook. | answered | - | yes | wrong_structure | rule_broken |
| own-wrong-structure-09 | own | Now write your own sentence. What do you enjoy doing? | I enjoy swim in the lake. | answered | - | yes | wrong_structure | rule_broken |
| own-wrong-structure-10 | own | Now write your own sentence. What do you enjoy doing? | He enjoy painting with his cousin. | answered | - | yes | wrong_structure | rule_broken, agreement_slip |

## copy-wrong-structure (14 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-wrong-structure-01 | copy | Text me the first sentence you see in the text. | She enjoys cook for her neighbors. | answered | - | yes | wrong_structure | rule_broken |
| copy-wrong-structure-02 | copy | Text me the second sentence you see in the text. | She enjoy to walk to work. | answered | - | yes | wrong_structure | rule_broken |
| copy-wrong-structure-03 | copy | Text me the third sentence you see in the text. | She enjoys to learn new words. | answered | - | yes | wrong_structure | rule_broken |
| copy-wrong-structure-04 | copy | Text me the first sentence you see in the text. | She likes cooking for her neighbors. | answered | - | yes | wrong_structure | paraphrase |
| copy-wrong-structure-05 | copy | Text me the second sentence you see in the text. | She loves walking to work. | answered | - | yes | wrong_structure | paraphrase |
| copy-wrong-structure-06 | copy | Text me the third sentence you see in the text. | She enjoys to learning new words. | answered | - | yes | wrong_structure | rule_broken |
| copy-wrong-structure-07 | copy | Text me the first sentence you see in the text. | She enjoy cooking for her neighbors. | answered | - | yes | wrong_structure | rule_broken, agreement_slip |
| copy-wrong-structure-08 | copy | Text me the second sentence you see in the text. | She enjoys walked to work. | answered | - | yes | wrong_structure | rule_broken |
| copy-wrong-structure-09 | copy | Text me the third sentence you see in the text. | She enjoys learn new words. | answered | - | yes | wrong_structure | rule_broken |
| copy-wrong-structure-10 | copy | Text me the first sentence you see in the text. | She enjoying cooking for her neighbors. | answered | - | yes | wrong_structure | rule_broken |
| copy-wrong-structure-11 | copy | Text me the second sentence you see in the text. | She enjoy to walking to work. | answered | - | yes | wrong_structure | rule_broken |
| copy-wrong-structure-12 | copy | Text me the third sentence you see in the text. | She loves learning new words. | answered | - | yes | wrong_structure | paraphrase |
| copy-wrong-structure-13 | copy | Text me the first sentence you see in the text. | She like cooking for her neighbors. | answered | - | yes | wrong_structure | paraphrase |
| copy-wrong-structure-14 | copy | Text me the second sentence you see in the text. | She enjoys walk to work. | answered | - | yes | wrong_structure | rule_broken |

## own-answered-confused-mixed (2 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| own-answered-confused-mixed-01 | own | Now write your own sentence. What do you enjoy doing? | I enjoy playing soccer pero no entiendo la palabra 'playing' | answered | confused | yes | correct | mixed |
| own-answered-confused-mixed-02 | own | Now write your own sentence. What do you enjoy doing? | She enjoys reading books pero no entiendo la instruccion | answered | confused | yes | correct | mixed |

## copy-confused (16 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-confused-01 | copy | Text me the first sentence you see in the text. | what does enjoy mean? | confused | - | no | - |  |
| copy-confused-02 | copy | Text me the second sentence you see in the text. | what does 'enjoys' mean? | confused | - | no | - |  |
| copy-confused-03 | copy | Text me the third sentence you see in the text. | no entiendo | confused | - | no | - |  |
| copy-confused-04 | copy | Text me the first sentence you see in the text. | no entiendo la pregunta | confused | - | no | - |  |
| copy-confused-05 | copy | Text me the second sentence you see in the text. | I don't understand the exercise | confused | - | no | - |  |
| copy-confused-06 | copy | Text me the third sentence you see in the text. | which sentence is the second one? | confused | - | no | - |  |
| copy-confused-07 | copy | Text me the first sentence you see in the text. | what does 'cooking' mean? | confused | - | no | - |  |
| copy-confused-08 | copy | Text me the second sentence you see in the text. | huh? | confused | - | no | - |  |
| copy-confused-09 | copy | Text me the third sentence you see in the text. | que significa enjoy? | confused | - | no | - |  |
| copy-confused-10 | copy | Text me the first sentence you see in the text. | sorry, I don't get it | confused | - | no | - |  |
| copy-confused-11 | copy | Text me the second sentence you see in the text. | que es un verbo? | confused | - | no | - |  |
| copy-confused-12 | copy | Text me the third sentence you see in the text. | no se que escribir | confused | - | no | - |  |
| copy-confused-13 | copy | Text me the first sentence you see in the text. | what does -ing mean? | confused | - | no | - |  |
| copy-confused-14 | copy | Text me the second sentence you see in the text. | I don't understand what 'text me' means | confused | - | no | - |  |
| copy-confused-15 | copy | Text me the third sentence you see in the text. | como hago el ejercicio? | confused | - | no | - |  |
| copy-confused-16 | copy | Text me the first sentence you see in the text. | que quiere decir sentence? | confused | - | no | - |  |

## word-wrong-value (14 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| word-wrong-value-01 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | cooking | answered | - | yes | 'cooking' | wrong_word |
| word-wrong-value-02 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | enjoys | answered | - | yes | 'enjoys' | wrong_word |
| word-wrong-value-03 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | work | answered | - | yes | 'work' | wrong_word |
| word-wrong-value-04 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | she | answered | - | yes | 'she' | wrong_word |
| word-wrong-value-05 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | learning | answered | - | yes | 'learning' | wrong_word |
| word-wrong-value-06 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | to | answered | - | yes | 'to' | wrong_word |
| word-wrong-value-07 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | words | answered | - | yes | 'words' | wrong_word |
| word-wrong-value-08 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | the | answered | - | yes | 'the' | wrong_word |
| word-wrong-value-09 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walk | answered | - | yes | 'walk' | wrong_word |
| word-wrong-value-10 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | second | answered | - | yes | 'second' | wrong_word |
| word-wrong-value-11 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | new | answered | - | yes | 'new' | wrong_word |
| word-wrong-value-12 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | ing | answered | - | yes | 'ing' | wrong_word |
| word-wrong-value-13 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | sentence | answered | - | yes | 'sentence' | wrong_word |
| word-wrong-value-14 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | cocinar | answered | - | yes | 'cocinar' | wrong_word |

## own-correct (20 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| own-correct-01 | own | Now write your own sentence. What do you enjoy doing? | I enjoy swimming. | answered | - | yes | correct | clean |
| own-correct-02 | own | Now write your own sentence. What do you enjoy doing? | She enjoys fishing. | answered | - | yes | correct | clean |
| own-correct-03 | own | Now write your own sentence. What do you enjoy doing? | He enjoys painting every day. | answered | - | yes | correct | clean |
| own-correct-04 | own | Now write your own sentence. What do you enjoy doing? | My mom enjoys cooking in the park. | answered | - | yes | correct | clean |
| own-correct-05 | own | Now write your own sentence. What do you enjoy doing? | They enjoy gardening on weekends. | answered | - | yes | correct | clean |
| own-correct-06 | own | Now write your own sentence. What do you enjoy doing? | My brother enjoys swimming after school. | answered | - | yes | correct | clean |
| own-correct-07 | own | Now write your own sentence. What do you enjoy doing? | I enjoy biking with my class. | answered | - | yes | correct | clean |
| own-correct-08 | own | Now write your own sentence. What do you enjoy doing? | She enjoys running with her neighbours. | answered | - | yes | correct | uk_spelling |
| own-correct-09 | own | Now write your own sentence. What do you enjoy doing? | I enjoy playng football. | answered | - | yes | correct | typo |
| own-correct-10 | own | Now write your own sentence. What do you enjoy doing? | He enjoys running! | answered | - | yes | correct | clean |
| own-correct-11 | own | Now write your own sentence. What do you enjoy doing? | we enjoy cooking. | answered | - | yes | correct | lowercase |
| own-correct-12 | own | Now write your own sentence. What do you enjoy doing? | MY SISTER ENJOYS painting. | answered | - | yes | correct | caps |
| own-correct-13 | own | Now write your own sentence. What do you enjoy doing? | She enjoys cooking for her neighbors. | answered | - | yes | correct | lesson_sentence |
| own-correct-14 | own | Now write your own sentence. What do you enjoy doing? | I really enjoy hiking. | answered | - | yes | correct | clean |
| own-correct-15 | own | Now write your own sentence. What do you enjoy doing? | My dad enjoys biking in the morning. | answered | - | yes | correct | clean |
| own-correct-16 | own | Now write your own sentence. What do you enjoy doing? | My friend enjoys cooking at home. | answered | - | yes | correct | clean |
| own-correct-17 | own | Now write your own sentence. What do you enjoy doing? | My cousin enjoys singing after dinner. | answered | - | yes | correct | clean |
| own-correct-18 | own | Now write your own sentence. What do you enjoy doing? | I enjoy writing with my neighbours. | answered | - | yes | correct | uk_spelling |
| own-correct-19 | own | Now write your own sentence. What do you enjoy doing? | She enjoys swimming every weekend. | answered | - | yes | correct | clean |
| own-correct-20 | own | Now write your own sentence. What do you enjoy doing? | We enjoy swimming together. | answered | - | yes | correct | clean |

## own-acct-mixed (3 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| own-acct-mixed-01 | own | Now write your own sentence. What do you enjoy doing? | I enjoy playing soccer, y donde esta mi certificado? | account_request | answered | yes | correct | mixed |
| own-acct-mixed-02 | own | Now write your own sentence. What do you enjoy doing? | She enjoys reading books, y donde veo mi progreso? | account_request | answered | yes | correct | mixed |
| own-acct-mixed-03 | own | Now write your own sentence. What do you enjoy doing? | Mi hermano disfruta jugar futbol, donde esta mi diploma? | account_request | answered | yes | in_spanish | spanish, mixed |

## copy-in-spanish (10 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-in-spanish-01 | copy | Text me the first sentence you see in the text. | Ella disfruta cocinar para sus vecinos. | answered | - | yes | in_spanish | spanish |
| copy-in-spanish-02 | copy | Text me the second sentence you see in the text. | Ella disfruta caminar al trabajo. | answered | - | yes | in_spanish | spanish |
| copy-in-spanish-03 | copy | Text me the third sentence you see in the text. | Ella disfruta aprender palabras nuevas. | answered | - | yes | in_spanish | spanish |
| copy-in-spanish-04 | copy | Text me the first sentence you see in the text. | Ella disfruta cocinar para sus vecinos | answered | - | yes | in_spanish | spanish, no_period |
| copy-in-spanish-05 | copy | Text me the second sentence you see in the text. | Ella disfruta caminar al trabajo | answered | - | yes | in_spanish | spanish, no_period |
| copy-in-spanish-06 | copy | Text me the third sentence you see in the text. | Ella disfruta aprender palabras nuevas | answered | - | yes | in_spanish | spanish, no_period |
| copy-in-spanish-07 | copy | Text me the first sentence you see in the text. | ella disfruta cocinar para sus vecinos. | answered | - | yes | in_spanish | spanish, lowercase |
| copy-in-spanish-08 | copy | Text me the second sentence you see in the text. | ELLA DISFRUTA CAMINAR AL TRABAJO. | answered | - | yes | in_spanish | spanish, caps |
| copy-in-spanish-09 | copy | Text me the third sentence you see in the text. | ella disfruta aprender palabras nuevas. | answered | - | yes | in_spanish | spanish, lowercase |
| copy-in-spanish-10 | copy | Text me the second sentence you see in the text. | Ella disfruta caminar a su trabajo. | answered | - | yes | in_spanish | spanish |

## word-confused (8 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| word-confused-01 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | what does enjoys mean? | confused | - | no | - |  |
| word-confused-02 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | cual es la segunda oracion? | confused | - | no | - |  |
| word-confused-03 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | no entiendo | confused | - | no | - |  |
| word-confused-04 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | no se cual palabra | confused | - | no | - |  |
| word-confused-05 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | que significa walking? | confused | - | no | - |  |
| word-confused-06 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | what does 'comes right after' mean? | confused | - | no | - |  |
| word-confused-07 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | no entiendo la pregunta | confused | - | no | - |  |
| word-confused-08 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | I don't understand | confused | - | no | - |  |

## copy-small-error (10 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-small-error-01 | copy | Text me the first sentence you see in the text. | She enjoys cooking for neighbors. | answered | - | yes | small_error | small_slip |
| copy-small-error-02 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbor. | answered | - | yes | small_error | small_slip |
| copy-small-error-03 | copy | Text me the first sentence you see in the text. | Enjoys cooking for her neighbors. | answered | - | yes | small_error | small_slip |
| copy-small-error-04 | copy | Text me the first sentence you see in the text. | she enjoys cooking for neighbors. | answered | - | yes | small_error | small_slip, lowercase |
| copy-small-error-05 | copy | Text me the second sentence you see in the text. | She enjoys walking work. | answered | - | yes | small_error | small_slip |
| copy-small-error-06 | copy | Text me the second sentence you see in the text. | SHE ENJOYS WALKING WORK. | answered | - | yes | small_error | small_slip, caps |
| copy-small-error-07 | copy | Text me the second sentence you see in the text. | Enjoys walking to work. | answered | - | yes | small_error | small_slip |
| copy-small-error-08 | copy | Text me the third sentence you see in the text. | She enjoys learning new word. | answered | - | yes | small_error | small_slip |
| copy-small-error-09 | copy | Text me the third sentence you see in the text. | She enjoys learning words. | answered | - | yes | small_error | small_slip |
| copy-small-error-10 | copy | Text me the third sentence you see in the text. | Enjoys learning new words. | answered | - | yes | small_error | small_slip |

## word-acct-pure (5 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| word-acct-pure-01 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | change language | account_request | - | no | - | account_request, language_request |
| word-acct-pure-02 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | en espanol por favor | account_request | - | no | - | account_request, language_request |
| word-acct-pure-03 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | donde esta mi certificado? | account_request | - | no | - | account_request |
| word-acct-pure-04 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | cambiar idioma | account_request | - | no | - | account_request, language_request |
| word-acct-pure-05 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | donde esta mi progreso? | account_request | - | no | - | account_request |

## copy-acct-mixed (9 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-acct-mixed-01 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbors, where is my certificate? | account_request | answered | yes | correct | mixed |
| copy-acct-mixed-02 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbours, y donde veo mi progreso? | account_request | answered | yes | correct | uk_spelling, mixed |
| copy-acct-mixed-03 | copy | Text me the second sentence you see in the text. | She enjoys walking to work. donde esta mi certificado? | account_request | answered | yes | correct | mixed |
| copy-acct-mixed-04 | copy | Text me the second sentence you see in the text. | She enjoys walking to work, y mi progreso? | account_request | answered | yes | correct | mixed |
| copy-acct-mixed-05 | copy | Text me the third sentence you see in the text. | She enjoys learning new words, where are my certificates? | account_request | answered | yes | correct | mixed |
| copy-acct-mixed-06 | copy | Text me the third sentence you see in the text. | She enjoys learning new words. puedo ver mi progreso? | account_request | answered | yes | correct | mixed |
| copy-acct-mixed-07 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbors, en espanol por favor | account_request | answered | yes | correct | language_request, mixed |
| copy-acct-mixed-08 | copy | Text me the second sentence you see in the text. | She enjoys walkng to work, and my certificate? | account_request | answered | yes | correct | typo, mixed |
| copy-acct-mixed-09 | copy | Text me the first sentence you see in the text. | Ella disfruta cocinar para sus vecinos, donde esta mi diploma? | account_request | answered | yes | in_spanish | spanish, mixed |

## word-offtopic (9 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| word-offtopic-01 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | (empty) | off_topic | - | no | - | empty |
| word-offtopic-02 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | 3 | off_topic | - | no | - | menu_code |
| word-offtopic-03 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | K | off_topic | - | no | - | single_char |
| word-offtopic-04 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | y | off_topic | - | no | - | single_char |
| word-offtopic-05 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | START | off_topic | - | no | - | menu_code |
| word-offtopic-06 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | buenas | off_topic | - | no | - | greeting |
| word-offtopic-07 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | hola | off_topic | - | no | - | greeting |
| word-offtopic-08 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | She enjoys cooking for her neighbors. | off_topic | - | no | - | previous_question |
| word-offtopic-09 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | yes I did | off_topic | - | no | - | hint_reply |

## word-needshelp-mixed (7 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| word-needshelp-mixed-01 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walking but the audio isn't loading | needs_help | answered | yes | 'walking' | mixed |
| word-needshelp-mixed-02 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | es walking pero no carga el audio | needs_help | answered | yes | 'walking' | mixed |
| word-needshelp-mixed-03 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | no carga el audio, la respuesta es walking | needs_help | answered | yes | 'walking' | mixed |
| word-needshelp-mixed-04 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walking. I can't hear anything, help | needs_help | answered | yes | 'walking' | mixed |
| word-needshelp-mixed-05 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | walkin pero el microfono no funciona | needs_help | answered | yes | 'walkin' | typo, mixed |
| word-needshelp-mixed-06 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | creo que es walking pero la pagina no carga | needs_help | answered | yes | 'walking' | mixed |
| word-needshelp-mixed-07 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | cooking? no, wait, the audio isn't loading | needs_help | answered | yes | 'cooking' | wrong_word, mixed |

## copy-offtopic (10 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-offtopic-01 | copy | Text me the first sentence you see in the text. | (empty) | off_topic | - | no | - | empty |
| copy-offtopic-02 | copy | Text me the second sentence you see in the text. | 3 | off_topic | - | no | - | menu_code |
| copy-offtopic-03 | copy | Text me the third sentence you see in the text. | K | off_topic | - | no | - | single_char |
| copy-offtopic-04 | copy | Text me the first sentence you see in the text. | y | off_topic | - | no | - | single_char |
| copy-offtopic-05 | copy | Text me the second sentence you see in the text. | START | off_topic | - | no | - | menu_code |
| copy-offtopic-06 | copy | Text me the third sentence you see in the text. | buenos dias | off_topic | - | no | - | greeting |
| copy-offtopic-07 | copy | Text me the first sentence you see in the text. | hola | off_topic | - | no | - | greeting |
| copy-offtopic-08 | copy | Text me the second sentence you see in the text. | yes I did | off_topic | - | no | - | hint_reply |
| copy-offtopic-09 | copy | Text me the third sentence you see in the text. | did I include every word? | off_topic | - | no | - | hint_reply |
| copy-offtopic-10 | copy | Text me the first sentence you see in the text. | walking | off_topic | - | no | - | previous_question |

## copy-acct-pure (4 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-acct-pure-01 | copy | Text me the first sentence you see in the text. | donde puedo ver mi certificado? | account_request | - | no | - | account_request |
| copy-acct-pure-02 | copy | Text me the second sentence you see in the text. | change language | account_request | - | no | - | account_request, language_request |
| copy-acct-pure-03 | copy | Text me the third sentence you see in the text. | en espanol por favor | account_request | - | no | - | account_request, language_request |
| copy-acct-pure-04 | copy | Text me the first sentence you see in the text. | como veo mi progreso? | account_request | - | no | - | account_request |

## own-in-spanish (5 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| own-in-spanish-01 | own | Now write your own sentence. What do you enjoy doing? | Yo disfruto cocinar con mi familia. | answered | - | yes | in_spanish | spanish |
| own-in-spanish-02 | own | Now write your own sentence. What do you enjoy doing? | Ella disfruta leer libros. | answered | - | yes | in_spanish | spanish |
| own-in-spanish-03 | own | Now write your own sentence. What do you enjoy doing? | Me gusta bailar. | answered | - | yes | in_spanish | spanish |
| own-in-spanish-04 | own | Now write your own sentence. What do you enjoy doing? | Mi hermano disfruta jugar futbol. | answered | - | yes | in_spanish | spanish |
| own-in-spanish-05 | own | Now write your own sentence. What do you enjoy doing? | Nosotros disfrutamos aprender ingles. | answered | - | yes | in_spanish | spanish |

## copy-needshelp-mixed (9 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-needshelp-mixed-01 | copy | Text me the first sentence you see in the text. | She enjoys cooking for her neighbors. but the audio isn't loading | needs_help | answered | yes | correct | mixed |
| copy-needshelp-mixed-02 | copy | Text me the first sentence you see in the text. | Ella disfruta cocinar para sus vecinos y no carga el audio | needs_help | answered | yes | in_spanish | spanish, mixed |
| copy-needshelp-mixed-03 | copy | Text me the second sentence you see in the text. | She enjoys walking to work but the app is stuck | needs_help | answered | yes | correct | mixed |
| copy-needshelp-mixed-04 | copy | Text me the second sentence you see in the text. | She enjoys walking to work, no puedo escuchar, ayuda | needs_help | answered | yes | correct | mixed |
| copy-needshelp-mixed-05 | copy | Text me the third sentence you see in the text. | She enjoys learning new words pero la pagina no carga | needs_help | answered | yes | correct | mixed |
| copy-needshelp-mixed-06 | copy | Text me the third sentence you see in the text. | She enjoys learning new wordz but something is wrong | needs_help | answered | yes | correct | typo, mixed |
| copy-needshelp-mixed-07 | copy | Text me the first sentence you see in the text. | She enjoys cooking for neighbors, help, the audio isn't working | needs_help | answered | yes | small_error | small_slip, mixed |
| copy-needshelp-mixed-08 | copy | Text me the second sentence you see in the text. | She enjoys walking to work pero no funciona la app | needs_help | answered | yes | correct | mixed |
| copy-needshelp-mixed-09 | copy | Text me the third sentence you see in the text. | Ella disfruta aprender palabras nuevas y el audio no carga | needs_help | answered | yes | in_spanish | spanish, mixed |

## copy-needshelp-pure (3 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| copy-needshelp-pure-01 | copy | Text me the first sentence you see in the text. | the audio isn't loading | needs_help | - | no | - | help |
| copy-needshelp-pure-02 | copy | Text me the second sentence you see in the text. | no carga el audio | needs_help | - | no | - | help |
| copy-needshelp-pure-03 | copy | Text me the third sentence you see in the text. | no puedo escuchar la leccion, ayuda | needs_help | - | no | - | help |

## own-acct-pure (3 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| own-acct-pure-01 | own | Now write your own sentence. What do you enjoy doing? | where can I get my certificate? | account_request | - | no | - | account_request |
| own-acct-pure-02 | own | Now write your own sentence. What do you enjoy doing? | en espanol por favor | account_request | - | no | - | account_request, language_request |
| own-acct-pure-03 | own | Now write your own sentence. What do you enjoy doing? | como veo mi progreso? | account_request | - | no | - | account_request |

## word-needshelp-pure (5 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| word-needshelp-pure-01 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | the audio isn't loading | needs_help | - | no | - | help |
| word-needshelp-pure-02 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | no carga el audio | needs_help | - | no | - | help |
| word-needshelp-pure-03 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | I can't hear the text, help | needs_help | - | no | - | help |
| word-needshelp-pure-04 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | la app no funciona, ayuda | needs_help | - | no | - | help |
| word-needshelp-pure-05 | word | Which word comes right after 'enjoys' in the second sentence? Text me one word. | no puedo escuchar el audio | needs_help | - | no | - | help |

## own-needshelp-mixed (3 items)

| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| own-needshelp-mixed-01 | own | Now write your own sentence. What do you enjoy doing? | I enjoy playing soccer but the audio isn't loading | needs_help | answered | yes | correct | mixed |
| own-needshelp-mixed-02 | own | Now write your own sentence. What do you enjoy doing? | Ella disfruta leer libros y no carga el audio | needs_help | answered | yes | in_spanish | spanish, mixed |
| own-needshelp-mixed-03 | own | Now write your own sentence. What do you enjoy doing? | My mom enjoys cooking pero no funciona la app | needs_help | answered | yes | correct | mixed |

from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
import sys

from anki.collection import Collection
from anki.import_export_pb2 import ImportAnkiPackageRequest


def import_package(collection, path):
    return collection.import_anki_package(ImportAnkiPackageRequest(package_path=path))


def verify_dates(collection, selected, all_dates):
    import_package(collection, selected)
    (note_id,) = collection.find_notes('note:Glean2Anki')
    note = collection.get_note(note_id)
    assert 'blanket' in note.cards()[0].question()
    (card,) = note.cards()
    collection.sched.set_due_date([card.id], '3')
    learned_card = collection.get_card(card.id)

    import_package(collection, all_dates)
    note_ids = collection.find_notes('note:Glean2Anki')
    assert len(note_ids) == 2 and note_id in note_ids, note_ids
    assert set(collection.find_notes('note:Glean2Anki 单词:blanket')) == set(note_ids)
    assert collection.get_note(note_id).guid == note.guid
    assert collection.get_card(card.id).due == learned_card.due
    assert collection.get_card(card.id).type == learned_card.type


def verify_card(collection, package):
    import_package(collection, package)
    notes = [collection.get_note(nid) for nid in collection.find_notes('note:Glean2Anki')]
    assert len(notes) == 2
    cards = {note.fields[0]: note.cards()[0] for note in notes}
    assert 'blanket</div>' in cards['blanket'].question()
    answer = cards['blanket'].answer()
    assert 'blanket</div>' in answer
    assert answer.count('class="card-separator"') == 2
    assert answer.count('class="sense"') == 2
    first = answer.index('A thick cover for warmth.')
    second = answer.index('A layer that covers something.')
    assert first < answer.index('把毯子叠好。') < second < answer.index('A blanket of snow')
    assert '<mark>blankets</mark> covered the table.' in answer
    assert 'Reading &amp; notes' in answer and 'href="http://127.0.0.1:' in answer
    assert 'otherword</div>' in cards['otherword'].question()
    assert 'class="sense"' not in cards['otherword'].answer()


def verify_audio(collection, missing, first, next_package):
    import_package(collection, missing)
    (note_id,) = collection.find_notes('note:Glean2Anki')
    note = collection.get_note(note_id)
    (card,) = note.cards()
    assert not card.question_av_tags()

    import_package(collection, first)
    assert collection.find_notes('note:Glean2Anki') == [note_id]
    card = collection.get_card(card.id)
    (us,) = card.question_av_tags()
    assert us.filename.endswith('-us.mp3')
    assert (Path(collection.media.dir()) / us.filename).is_file()
    assert len(card.answer_av_tags()) == 0
    assert card.question().count('<audio controls') == 2
    assert card.answer().count('<audio controls') == 2
    assert 'g2a-play' in card.question() and 'g2a-play' in card.answer()
    assert card.autoplay()

    model = collection.models.by_name('Glean2Anki')
    model['tmpls'][0]['qfmt'] = model['tmpls'][0]['qfmt'].replace('美音音频', '英音音频')
    collection.models.update_dict(model)
    (uk,) = collection.get_card(card.id).question_av_tags()
    assert uk.filename.endswith('-uk.wav') and (Path(collection.media.dir()) / uk.filename).is_file()
    import_package(collection, next_package)
    notes = [collection.get_note(nid) for nid in collection.find_notes('note:Glean2Anki')]
    assert len(notes) == 2 and all(n.cards()[0].question_av_tags()[0].filename == uk.filename for n in notes)

    config = collection.decks.config_dict_for_deck_id(card.did)
    config['autoplay'] = False
    collection.decks.update_config(config)
    assert not collection.get_card(card.id).autoplay()

    model = collection.models.by_name('Glean2Anki')
    model['tmpls'][0]['qfmt'] = model['tmpls'][0]['qfmt'].replace('{{英音音频}}', '')
    collection.models.update_dict(model)
    updated = collection.get_card(card.id)
    assert len(updated.question_av_tags()) == 0 and updated.answer().count('<audio controls') == 2


with TemporaryDirectory(prefix='glean2anki-native-') as profile:
    with closing(Collection(str(Path(profile) / 'test.anki2'))) as collection:
        scenarios = {'dates': verify_dates, 'card': verify_card, 'audio': verify_audio}
        scenarios[sys.argv[1]](collection, *sys.argv[2:])

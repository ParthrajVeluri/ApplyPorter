"""Text in another language is refused before a model sees it. The short texts here are the only foreign ones."""
import pytest

from backend.ai import model
from backend.drafting.drafts import draft_answers
from backend.filling.answers import answer_fields
from backend.filling.form import Field, Profile
from backend.language.english import is_foreign
from backend.profile.resume_reader import ask_model
from backend.settings import AppError

SPANISH = """Experiencia laboral. Conductor de autobuses en Ejemplo S.A., de marzo de 2019 a la actualidad. Conduje doce
rutas por la ciudad, ayudé a los pasajeros y formé a los conductores nuevos. Educación: título en transporte."""
GERMAN = """Berufserfahrung. Busfahrer bei der Beispiel GmbH von März 2019 bis heute. Ich fuhr zwölf Strecken in der
Stadt, half den Fahrgästen und bildete neue Fahrer aus. Ausbildung: Abschluss im Bereich Verkehr."""
JAPANESE = "職務経歴。二〇一九年三月から現在まで、例示株式会社でバスの運転手として勤務。" * 6
ENGLISH = """Zoë Núñez Müller, 12 Rue de l'Hôpital, Genève. Bus driver at Société Générale des Transports and Straßenbahn
München GmbH. Drove twelve routes through the city, helped passengers and trained new drivers. Speaks French."""


@pytest.fixture(autouse=True)
def no_model(monkeypatch):
    monkeypatch.setattr(model, "chat", lambda *_, **__: pytest.fail("the model was asked"))


@pytest.mark.parametrize("text", [SPANISH, GERMAN, JAPANESE])
def test_other_languages_are_refused_before_the_model(text):
    fields = [Field(id="1", label="Why do you want this job?", kind="textarea")]
    for ask in (lambda: ask_model(text), lambda: answer_fields(fields, Profile(resume={}), text),
                lambda: draft_answers(fields, Profile(resume={}), text)):
        with pytest.raises(AppError, match="in English only"):
            ask()


@pytest.mark.parametrize("labels", [
    ["Nombre", "Apellidos", "Teléfono", "Género", "¿Tienes alguna discapacidad?"],
    ["Vorname", "Nachname", "E-Mail", "Geschlecht", "Haben Sie eine Behinderung?"],
    ["氏名", "電話番号", "履歴書をアップロードしてください", "性別", "あなたの国籍を教えてください", "現在の会社と役職"]])
def test_a_foreign_form_is_not_filled_in(labels):
    with pytest.raises(AppError, match="this form"):
        answer_fields([Field(id=str(i), label=label, kind="text") for i, label in enumerate(labels)], Profile(resume={}))


def test_english_with_foreign_names_is_fine():
    assert not is_foreign(ENGLISH) and not is_foreign("Universität Zürich")


import { useEffect, useState } from 'preact/hooks';
import {
  Button,
  Checkbox,
  FluentProvider,
  Input,
  Label,
  Spinner,
  Text,
  Title2,
  makeStyles,
  tokens,
  webDarkTheme,
} from '@fluentui/react-components';
import {
  ArrowRight24Regular,
  Person24Regular,
  People24Regular,
  Warning24Regular,
} from '@fluentui/react-icons';

import { InitialConnection } from './components/InitialConnection.jsx';
import { Contacts } from './components/Contacts.jsx';

import {
  createProfile,
  loadContacts,
  loadProfile,
  loadUi,
  removeContact,
  saveUi,
} from './core/contacts.js';

const useStyles = makeStyles({
  shell: {
    minHeight: '100vh',
    backgroundColor: tokens.colorNeutralBackground1,
  },
  app: {
    display: 'flex',
    flexDirection: 'column',
    gap: '24px',
    width: '100%',
    maxWidth: '760px',
    margin: '0 auto',
    padding: '32px 24px',
    boxSizing: 'border-box',
  },
  header: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  headerTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
  },
  subtitle: {
    color: tokens.colorNeutralForeground2,
  },
  manualSwitch: {
    marginTop: '8px',
  },
  panel: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    maxWidth: '420px',
    padding: '24px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  nameInput: {
    width: '100%',
  },
  primaryButton: {
    alignSelf: 'flex-start',
  },
  error: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground1,
    color: tokens.colorPaletteRedForeground1,
  },
  loading: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '16px 0',
  },
});

function NameForm({ onSubmit }) {
  const styles = useStyles();
  const [name, setName] = useState('');

  return (
    <section class={styles.panel}>
      <Title2>What should peers call you?</Title2>

      <Label htmlFor="profile-name">Your name</Label>

      <Input
        id="profile-name"
        class={styles.nameInput}
        value={name}
        onChange={(_, data) => setName(data.value)}
        placeholder="Your name"
        maxLength={40}
        contentBefore={<Person24Regular />}
      />

      <Button
        class={styles.primaryButton}
        appearance="primary"
        icon={<ArrowRight24Regular />}
        iconPosition="after"
        disabled={!name.trim()}
        onClick={() => onSubmit(name.trim())}
      >
        Continue
      </Button>
    </section>
  );
}

export function App() {
  const styles = useStyles();

  const [profile, setProfile] = useState(() => loadProfile());
  const [contacts, setContacts] = useState([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [ui, setUi] = useState(() => loadUi());
  const [adopt, setAdopt] = useState(null);
  const [manualContact, setManualContact] = useState(null);

  const manualOnly = !!ui.manualOnly;

  useEffect(() => {
    loadContacts()
      .then(setContacts)
      .catch((err) =>
        setLoadError(err.message || 'Could not read contacts'),
      )
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    saveUi(ui);
  }, [ui]);

  function upsert(contact) {
    setContacts((prev) =>
      [...prev.filter((c) => c.id !== contact.id), contact].sort(
        (a, b) => a.name.localeCompare(b.name),
      ),
    );
  }

  function onEstablished({ contact, link }) {
    setAdopt({ contactId: contact.id, link });

    if (manualOnly) {
      setManualContact(contact);
    } else {
      upsert(contact);
    }

    setUi({
      ...ui,
      view: 'contacts',
      activeId: contact.id,
    });
  }

  function toggleManualOnly(enabled) {
    setManualContact(null);
    setAdopt(null);

    setUi({
      ...ui,
      manualOnly: enabled,
      view: enabled ? 'wizard' : 'contacts',
      activeId: null,
    });
  }

  function startManualSession() {
    setManualContact(null);
    setAdopt(null);

    setUi({
      ...ui,
      view: 'wizard',
      activeId: null,
    });
  }

  async function onRemove(id) {
    await removeContact(id);
    setContacts((prev) => prev.filter((c) => c.id !== id));

    if (ui.activeId === id) {
      setUi({ ...ui, activeId: null });
    }
  }

  const showWizard =
    ready &&
    profile &&
    (manualOnly
      ? !manualContact
      : ui.view === 'wizard' || contacts.length === 0);

  return (
    <FluentProvider theme={webDarkTheme} className={styles.shell}>
      <main class={styles.app}>
      <header class={styles.header}>
        <div class={styles.headerTitle}>
          <People24Regular fontSize={28} />
          <h1>Pier</h1>
        </div>

        <Text className={styles.subtitle}>
          {profile
            ? `Signed in as ${profile.name}`
            : 'Peer-to-peer connection'}
        </Text>

        {profile && ready && (
          <Checkbox
            class={styles.manualSwitch}
            checked={manualOnly}
            onChange={(_, data) => toggleManualOnly(data.checked)}
            label="Manual signaling only"
          />
        )}
      </header>

      {loadError && (
        <div class={styles.error} role="alert">
          <Warning24Regular />
          <Text>{loadError}</Text>
        </div>
      )}

      {!profile && (
        <NameForm
          onSubmit={(name) => setProfile(createProfile(name))}
        />
      )}

      {profile && !ready && (
        <div class={styles.loading}>
          <Spinner size="medium" />
          <Text>Loading contacts...</Text>
        </div>
      )}

      {showWizard && (
        <InitialConnection
          profile={profile}
          manualOnly={manualOnly}
          onEstablished={onEstablished}
          onCancel={
            !manualOnly && contacts.length
              ? () => setUi({ ...ui, view: 'contacts' })
              : undefined
          }
        />
      )}

      {profile && ready && !showWizard && (
        <Contacts
          profile={profile}
          contacts={
            manualOnly
              ? manualContact
                ? [manualContact]
                : []
              : contacts
          }
          activeId={
            manualOnly
              ? manualContact?.id
              : ui.activeId
          }
          adopt={adopt}
          manualOnly={manualOnly}
          onSelect={(id) =>
            setUi({ ...ui, activeId: id })
          }
          onAdd={
            manualOnly
              ? startManualSession
              : () =>
                  setUi({
                    ...ui,
                    view: 'wizard',
                    activeId: null,
                  })
          }
          onRemove={onRemove}
          onContactUpdated={manualOnly ? undefined : upsert}
        />
      )}
      </main>
    </FluentProvider>
  );
}

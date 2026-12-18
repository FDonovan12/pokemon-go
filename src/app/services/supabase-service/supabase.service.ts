import { computed, inject, Injectable, NgZone, signal } from '@angular/core';
import { environment } from '@environments/environment';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

@Injectable({
    providedIn: 'root',
})
export class SupabaseService {
    readonly client: SupabaseClient = createClient(environment.supabaseUrl, environment.supabaseAnonKey, {
        auth: {},
    });
    private zone = inject(NgZone);
    readonly session = signal<any>(null);

    readonly sessionReady = signal(false);

    constructor() {
        this.client.auth.getSession().then(({ data }) => {
            this.zone.run(() => {
                this.session.set(data.session);
                this.sessionReady.set(true);
            });
        });
        this.client.auth.getSession().then(({ data }) => {
            this.zone.run(() => this.session.set(data.session));
        });

        this.client.auth.onAuthStateChange((event, session) => {
            this.zone.run(() => this.session.set(session));
        });
    }

    currentUser = computed(() => this.session()?.user);
    readonly userId = computed(() => this.getUserId());

    getUserId(): string | null {
        const session = this.session();
        if (session) return session.user.id;
        return null;
    }

    isLoggedIn(): boolean {
        const id = this.userId();
        return id !== null;
    }

    signInWithGoogle() {
        return this.client.auth.signInWithOAuth({
            provider: 'google',
            options: { redirectTo: window.location.origin + '/pokemon-go/' },
        });
    }

    signOut() {
        this.client.auth.signOut();
    }

    getSession() {
        return this.client.auth.getSession();
    }
}

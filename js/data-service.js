(() => {
    const todoColumns = 'id, title, due_date, due_time, completed';

    function toTodo(row) {
        return {
            id: row.id,
            text: row.title,
            date: row.due_date,
            time: row.due_time?.slice(0, 5) ?? '',
            completed: row.completed
        };
    }

    window.todoService = {
        async list() {
            const { data, error } = await window.studyClient
                .from('todos')
                .select(todoColumns)
                .is('deleted_at', null)
                .order('created_at', { ascending: true });

            if (error) throw error;
            return data.map(toTodo);
        },

        async create({ text, date, time }) {
            const { data, error } = await window.studyClient
                .from('todos')
                .insert({
                    title: text.trim(),
                    due_date: date,
                    due_time: time || null
                })
                .select(todoColumns)
                .single();

            if (error) throw error;
            return toTodo(data);
        }
    };
})();
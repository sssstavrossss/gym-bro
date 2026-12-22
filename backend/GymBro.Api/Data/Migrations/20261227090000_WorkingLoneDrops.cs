using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// Makes each drop set stored with nothing to drop from a working set, as saves do since #458: one whose set before
    /// it, by position, is a warm-up, another exercise, another block or none. Its numbers and tick stay. A drop set after
    /// one of these still drops from it. Down leaves them, as which ones were drop sets isn't kept.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261227090000_WorkingLoneDrops")]
    public partial class WorkingLoneDrops : Migration
    {
        public const string Sql = """
            UPDATE workout_sets AS stored SET type = 'working'
            FROM (
                SELECT id, type, exercise_id, block,
                    lag(type) OVER run AS before_type,
                    lag(exercise_id) OVER run AS before_exercise,
                    lag(block) OVER run AS before_block
                FROM workout_sets
                WINDOW run AS (PARTITION BY session_id ORDER BY position)
            ) AS sets
            WHERE stored.id = sets.id AND sets.type = 'drop'
                AND (sets.before_type IS NULL OR sets.before_type = 'warmup'
                    OR sets.before_exercise <> sets.exercise_id OR sets.before_block <> sets.block);
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql(Sql);

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
        }
    }
}

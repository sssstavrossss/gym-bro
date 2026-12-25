using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>A Cardio or Mobility plan keeps the weekday its first workout was put on, so Use again starts from the days chosen.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261231120000_KeepFirstDay")]
    public partial class KeepFirstDay : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "first_day",
                table: "training_plans",
                type: "integer",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "first_day", table: "training_plans");
        }
    }
}
